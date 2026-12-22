//! Android's DataStore files (`files/datastore/<name>.preferences_pb`): one message, a map from
//! a name to a typed value.

use std::collections::BTreeMap;

use crate::wire::Fields;
use crate::{LegacyError, Secret};

/// Largest file read. The old app's largest, a list of signed payments, is a few kilobytes each.
pub const MAX_BYTES: usize = 4 * 1024 * 1024;
const MAX_ENTRIES: usize = 4096;

/// A value; any string may be a link that holds a key, so none is shown by `Debug`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Pref {
    Bool(bool),
    Number(i64),
    Text(Secret),
    Bytes(Secret),
    /// A float or a set of strings: nothing here reads one.
    Other,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Prefs(BTreeMap<String, Pref>);

impl Prefs {
    /// Reads a whole file. An empty one is a store that holds nothing.
    pub fn parse(file: &[u8]) -> Result<Self, LegacyError> {
        if file.len() > MAX_BYTES {
            return Err(LegacyError::TooLarge("preferences"));
        }
        let mut out = BTreeMap::new();
        for field in Fields::new(file) {
            let (1, entry) = field? else {
                continue;
            };
            let (mut name, mut value) = (String::new(), Pref::Other);
            for field in Fields::new(entry.bytes()?) {
                match field? {
                    (1, v) => {
                        name = std::str::from_utf8(v.bytes()?)
                            .map_err(|_| LegacyError::Malformed("preference name"))?
                            .to_owned();
                    }
                    (2, v) => value = pref(v.bytes()?)?,
                    _ => {}
                }
            }
            out.insert(name, value);
            if out.len() > MAX_ENTRIES {
                return Err(LegacyError::TooLarge("preferences"));
            }
        }
        Ok(Self(out))
    }

    pub fn text(&self, name: &str) -> Option<&str> {
        self.secret(name)?.text()
    }

    pub fn secret(&self, name: &str) -> Option<&Secret> {
        match self.0.get(name)? {
            Pref::Text(s) if !s.is_empty() => Some(s),
            _ => None,
        }
    }

    pub fn bool(&self, name: &str) -> Option<bool> {
        match self.0.get(name)? {
            Pref::Bool(b) => Some(*b),
            _ => None,
        }
    }

    pub fn number(&self, name: &str) -> Option<i64> {
        match self.0.get(name)? {
            Pref::Number(n) => Some(*n),
            _ => None,
        }
    }

    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.0.keys().map(String::as_str)
    }
}

fn pref(message: &[u8]) -> Result<Pref, LegacyError> {
    let mut value = Pref::Other;
    for field in Fields::new(message) {
        value = match field? {
            (1, v) => Pref::Bool(v.varint()? != 0),
            // int32 and int64: two's complement in 64 bits either way.
            (3 | 4, v) => Pref::Number(v.varint()? as i64),
            (5, v) => Pref::Text(Secret::new(v.bytes()?.to_vec())),
            (8, v) => Pref::Bytes(Secret::new(v.bytes()?.to_vec())),
            _ => Pref::Other,
        };
    }
    Ok(value)
}
