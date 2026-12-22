//! The protobuf wire format, as far as the old files use it: fields of a message in memory
//! ([`Fields`]) and of a file read once from front to back ([`Stream`]).

use std::io::{Read, Seek, SeekFrom};

use zeroize::Zeroizing;

use crate::LegacyError;

const TRUNCATED: LegacyError = LegacyError::Malformed("truncated message");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Varint,
    Fixed64,
    Bytes,
    Fixed32,
}

fn tag(value: u64) -> Result<(u32, Kind), LegacyError> {
    let number = u32::try_from(value >> 3).map_err(|_| LegacyError::Malformed("field number"))?;
    if number == 0 {
        return Err(LegacyError::Malformed("field number"));
    }
    let kind = match value & 7 {
        0 => Kind::Varint,
        1 => Kind::Fixed64,
        2 => Kind::Bytes,
        5 => Kind::Fixed32,
        // Groups: neither app ever wrote one.
        _ => return Err(LegacyError::Malformed("wire type")),
    };
    Ok((number, kind))
}

fn varint(mut next: impl FnMut() -> Result<u8, LegacyError>) -> Result<u64, LegacyError> {
    let mut value = 0u64;
    for shift in (0..64).step_by(7) {
        let byte = next()?;
        let bits = u64::from(byte & 0x7f);
        if shift == 63 && bits > 1 {
            break;
        }
        value |= bits << shift;
        if byte & 0x80 == 0 {
            return Ok(value);
        }
    }
    Err(LegacyError::Malformed("varint"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Value<'a> {
    Varint(u64),
    Fixed64([u8; 8]),
    Bytes(&'a [u8]),
    Fixed32([u8; 4]),
}

impl<'a> Value<'a> {
    pub fn bytes(self) -> Result<&'a [u8], LegacyError> {
        match self {
            Self::Bytes(b) => Ok(b),
            _ => Err(LegacyError::Malformed("wire type")),
        }
    }

    pub fn varint(self) -> Result<u64, LegacyError> {
        match self {
            Self::Varint(v) => Ok(v),
            _ => Err(LegacyError::Malformed("wire type")),
        }
    }
}

/// The fields of a message in memory, in order; ends after the first error.
pub(crate) struct Fields<'a> {
    rest: &'a [u8],
}

impl<'a> Fields<'a> {
    pub fn new(message: &'a [u8]) -> Self {
        Self { rest: message }
    }

    fn varint(&mut self) -> Result<u64, LegacyError> {
        varint(|| {
            let (&byte, rest) = self.rest.split_first().ok_or(TRUNCATED)?;
            self.rest = rest;
            Ok(byte)
        })
    }

    fn array<const N: usize>(&mut self) -> Result<[u8; N], LegacyError> {
        let (head, rest) = self.rest.split_first_chunk::<N>().ok_or(TRUNCATED)?;
        self.rest = rest;
        Ok(*head)
    }

    fn field(&mut self) -> Result<(u32, Value<'a>), LegacyError> {
        let (number, kind) = tag(self.varint()?)?;
        let value = match kind {
            Kind::Varint => Value::Varint(self.varint()?),
            Kind::Fixed64 => Value::Fixed64(self.array()?),
            Kind::Fixed32 => Value::Fixed32(self.array()?),
            Kind::Bytes => {
                let len = usize::try_from(self.varint()?).map_err(|_| TRUNCATED)?;
                let (value, rest) = self.rest.split_at_checked(len).ok_or(TRUNCATED)?;
                self.rest = rest;
                Value::Bytes(value)
            }
        };
        Ok((number, value))
    }
}

impl<'a> Iterator for Fields<'a> {
    type Item = Result<(u32, Value<'a>), LegacyError>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.rest.is_empty() {
            return None;
        }
        let field = self.field();
        if field.is_err() {
            self.rest = &[];
        }
        Some(field)
    }
}

const WINDOW: usize = 64 * 1024;

/// The top level of a message in a file of any size. A field is taken whole, up to a cap, or
/// passed over with a seek. The window may hold plaintext keys, so it is zeroed on drop.
pub(crate) struct Stream<R> {
    source: R,
    window: Zeroizing<Vec<u8>>,
    at: usize,
    filled: usize,
    /// Bytes of the file after `at`, those in the window included.
    left: u64,
}

impl<R: Read + Seek> Stream<R> {
    pub fn new(mut source: R) -> Result<Self, LegacyError> {
        let left = source.seek(SeekFrom::End(0))?;
        source.seek(SeekFrom::Start(0))?;
        Ok(Self {
            source,
            window: Zeroizing::new(vec![0; WINDOW]),
            at: 0,
            filled: 0,
            left,
        })
    }

    fn fill(&mut self) -> Result<(), LegacyError> {
        if self.at < self.filled {
            return Ok(());
        }
        self.at = 0;
        self.filled = 0;
        loop {
            match self.source.read(&mut self.window) {
                Ok(0) => return Err(TRUNCATED),
                Ok(n) => {
                    self.filled = n;
                    return Ok(());
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e) => return Err(e.into()),
            }
        }
    }

    fn byte(&mut self) -> Result<u8, LegacyError> {
        self.left = self.left.checked_sub(1).ok_or(TRUNCATED)?;
        self.fill()?;
        let byte = self.window[self.at];
        self.at += 1;
        Ok(byte)
    }

    /// The next field's number and kind; `None` at the end of the file.
    pub fn tag(&mut self) -> Result<Option<(u32, Kind)>, LegacyError> {
        if self.left == 0 {
            return Ok(None);
        }
        tag(varint(|| self.byte())?).map(Some)
    }

    pub fn varint(&mut self) -> Result<u64, LegacyError> {
        varint(|| self.byte())
    }

    fn length(&mut self) -> Result<u64, LegacyError> {
        let len = self.varint()?;
        if len > self.left {
            return Err(TRUNCATED);
        }
        Ok(len)
    }

    fn pass(&mut self, len: u64) -> Result<(), LegacyError> {
        self.left = self.left.checked_sub(len).ok_or(TRUNCATED)?;
        let held = (self.filled - self.at) as u64;
        if len <= held {
            self.at += len as usize;
            return Ok(());
        }
        let ahead = i64::try_from(len - held).map_err(|_| TRUNCATED)?;
        self.source.seek(SeekFrom::Current(ahead))?;
        self.at = 0;
        self.filled = 0;
        Ok(())
    }

    /// Passes over the value of a field of `kind`.
    pub fn skip(&mut self, kind: Kind) -> Result<(), LegacyError> {
        match kind {
            Kind::Varint => self.varint().map(drop),
            Kind::Fixed64 => self.pass(8),
            Kind::Fixed32 => self.pass(4),
            Kind::Bytes => {
                let len = self.length()?;
                self.pass(len)
            }
        }
    }

    /// The value of a length-delimited field; `None`, passed over, when it is longer than `cap`.
    pub fn bytes(
        &mut self,
        kind: Kind,
        cap: usize,
    ) -> Result<Option<Zeroizing<Vec<u8>>>, LegacyError> {
        if kind != Kind::Bytes {
            return Err(LegacyError::Malformed("wire type"));
        }
        let len = self.length()?;
        if len > cap as u64 {
            self.pass(len)?;
            return Ok(None);
        }
        // Checked against the file's length above, and at most `cap`.
        let mut out = Zeroizing::new(Vec::with_capacity(len as usize));
        while out.len() < len as usize {
            self.fill()?;
            let n = (self.filled - self.at).min(len as usize - out.len());
            out.extend_from_slice(&self.window[self.at..self.at + n]);
            self.at += n;
            self.left -= n as u64;
        }
        Ok(Some(out))
    }
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::*;

    #[test]
    fn a_varint_ends_within_64_bits() {
        let max = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01];
        assert_eq!(Fields::new(&max).varint().unwrap(), u64::MAX);
        let mut over = max;
        over[9] = 0x02;
        assert!(Fields::new(&over).varint().is_err());
        assert!(Fields::new(&[0x80; 11]).varint().is_err());
        assert!(Fields::new(&[0x80]).varint().is_err());
    }

    #[test]
    fn a_length_past_the_end_is_refused_before_anything_is_reserved() {
        // Field 1, 2^62 bytes long.
        let message = [0x0a, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x40];
        let mut fields = Fields::new(&message);
        assert!(fields.next().unwrap().is_err());
        assert!(fields.next().is_none());
        for read in [true, false] {
            let mut stream = Stream::new(Cursor::new(message)).unwrap();
            let (_, kind) = stream.tag().unwrap().unwrap();
            if read {
                assert!(stream.bytes(kind, usize::MAX).is_err());
            } else {
                assert!(stream.skip(kind).is_err());
            }
        }
    }

    #[test]
    fn a_stream_passes_over_long_fields_and_reads_on() {
        let mut file = Vec::new();
        for (number, len) in [
            (4u8, WINDOW * 3 + 7),
            (3, 5),
            (4, WINDOW - 1),
            (3, WINDOW + 9),
        ] {
            file.push(number << 3 | 2);
            let mut n = len;
            while n >= 0x80 {
                file.push(n as u8 | 0x80);
                n >>= 7;
            }
            file.push(n as u8);
            file.resize(file.len() + len, number);
        }
        let mut stream = Stream::new(Cursor::new(&file)).unwrap();
        let mut read = Vec::new();
        while let Some((number, kind)) = stream.tag().unwrap() {
            if number == 3 {
                let value = stream.bytes(kind, usize::MAX).unwrap().unwrap();
                assert!(value.iter().all(|&b| b == 3));
                read.push(value.len());
            } else {
                stream.skip(kind).unwrap();
            }
        }
        assert_eq!(read, [5, WINDOW + 9]);
        let cut = &file[..file.len() - 1];
        let mut stream = Stream::new(Cursor::new(cut)).unwrap();
        let end = loop {
            match stream.tag() {
                Ok(Some((_, kind))) => {
                    if let Err(e) = stream.skip(kind) {
                        break e;
                    }
                }
                other => panic!("the cut was not seen: {other:?}"),
            }
        };
        assert_eq!(end, TRUNCATED);
    }

    #[test]
    fn groups_and_field_zero_are_refused() {
        for byte in [0x0b, 0x0c, 0x0e, 0x0f, 0x02] {
            assert!(
                Fields::new(&[byte, 0, 0]).next().unwrap().is_err(),
                "{byte:#x}"
            );
        }
    }
}
