"""Writes this directory's binary fixtures: `uv run --with cryptography python make.py`.

Made without any of the crate's code, so a test that reads them checks the format and the
cryptography, not a round trip. Every secret in them is a published BIP39 test vector or a
constant: worthless, and meant to be public.
"""

import hashlib
import hmac
import json
import pathlib
import plistlib
import struct

from cryptography.hazmat.primitives import padding, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

HERE = pathlib.Path(__file__).parent
PASSWORD = "7f3d1c5a-0000-4000-8000-00000000dead"
PIN = "1937"
WORDS_12 = "legal winner thank year wave sausage worth useful legal winner thank yellow"
WORDS_24 = " ".join(["letter advice cage absurd amount doctor acoustic avoid"] * 2) + (
    " letter advice cage absurd amount doctor acoustic bless"
)


def varint(n):
    out = b""
    n &= (1 << 64) - 1
    while n >= 0x80:
        out += bytes([n & 0x7F | 0x80])
        n >>= 7
    return out + bytes([n])


def num(field, n):
    return varint(field << 3) + varint(n)


def data(field, b):
    b = b.encode() if isinstance(b, str) else b
    return varint(field << 3 | 2) + varint(len(b)) + b


def seed(words):
    return hashlib.pbkdf2_hmac("sha512", words.encode(), b"mnemonic", 2048)


def blob(name, content):
    (HERE / name).write_bytes(content)


# ---- wallet files -----------------------------------------------------------


class Sealer:
    def __init__(self, n):
        self.salt, self.n, self.count = bytes(range(8)), n, 0
        wide = PASSWORD.encode("utf-16-be")
        self.key = hashlib.scrypt(wide, salt=self.salt, n=n, r=8, p=1, dklen=32, maxmem=1 << 28)

    def seal(self, plain):
        self.count += 1
        iv = hashlib.sha256(b"iv %d" % self.count).digest()[:16]
        pad = padding.PKCS7(128).padder()
        enc = Cipher(algorithms.AES(self.key), modes.CBC(iv)).encryptor()
        body = pad.update(plain) + pad.finalize()
        return data(1, iv) + data(2, enc.update(body) + enc.finalize())

    def parameters(self):
        return data(1, self.salt) + num(2, self.n) + num(3, 8) + num(4, 1)


def phrase(sealer, words, created_ms):
    if sealer is None:
        return num(1, 3) + data(2, words) + num(5, created_ms) + data(8, seed(words))
    return (
        num(1, 3)
        + num(5, created_ms)
        + data(6, sealer.seal(words.encode()))
        + data(9, sealer.seal(seed(words)))
        + num(10, 0x80000000)
    )


ORDER = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
HARDENED = 1 << 31


def account(words, path):
    """A hardened BIP32 path's public key and chain code, as dashj keeps them beside the phrase."""
    node = hmac.digest(b"Bitcoin seed", seed(words), "sha512")
    for index in path:
        step = hmac.digest(node[32:], b"\0" + node[:32] + struct.pack(">I", index), "sha512")
        key = (int.from_bytes(step[:32], "big") + int.from_bytes(node[:32], "big")) % ORDER
        node = key.to_bytes(32, "big") + step[32:]
    point = ec.derive_private_key(int.from_bytes(node[:32], "big"), ec.SECP256K1()).public_key()
    form = serialization.PublicFormat.CompressedPoint
    return point.public_bytes(serialization.Encoding.X962, form), node[32:]


def derived(words, path):
    public, chain_code = account(words, path)
    detail = data(1, chain_code) + b"".join(num(2, i) for i in path)
    return num(1, 4) + data(3, public) + data(7, detail)


def chain(sealer, words, coin, created_ms):
    """Both key chains of a wallet: the phrase, the account key and one key above it, twice."""
    bip44 = [44 | HARDENED, coin | HARDENED, HARDENED]
    return [
        phrase(sealer, words, created_ms),
        derived(words, [HARDENED]),
        phrase(sealer, words, created_ms),
        derived(words, bip44[:2]),
        derived(words, bip44),
        derived(words, bip44),
    ]


def loose(sealer, fill, created_ms):
    secret, public = bytes([fill]) * 32, b"\x03" + bytes([fill + 100]) * 32
    if sealer is None:
        return num(1, 1) + data(2, secret) + data(3, public) + num(5, created_ms)
    return num(1, 2) + data(6, sealer.seal(secret)) + data(3, public) + num(5, created_ms)


def wallet(network, sealer, keys, transactions):
    out = data(1, network) + data(2, bytes(32))
    out += b"".join(data(3, k) for k in keys)
    out += b"".join(data(4, bytes([4]) * size) for size in transactions)
    out += num(5, 1 if sealer is None else 2)
    if sealer is not None:
        out += data(6, sealer.parameters())
    return out + num(7, 1) + data(10, data(1, "org.dash.wallet.ext") + data(2, b"x") + num(3, 0))


sealer = Sealer(16384)
blob(
    "wallet-encrypted.pb",
    wallet(
        "org.darkcoin.test",
        sealer,
        chain(sealer, WORDS_12, 1, 1_600_000_000_000)
        + [loose(sealer, 7, 1_500_000_000_000), loose(sealer, 8, 0)],
        [10, 70_000, 3],
    ),
)
sealer = Sealer(65536)
blob(
    "wallet-24-words.pb",
    wallet("org.darkcoin.production", sealer, chain(sealer, WORDS_24, 5, 1_700_000_000_000), []),
)
watch_only = num(1, 1) + data(3, b"\x02" + bytes([9]) * 32)
blob(
    "wallet-plain.pb",
    wallet(
        "org.darkcoin.production",
        None,
        [phrase(None, WORDS_12, 1_425_492_298_000), loose(None, 5, 1_400_000_000_000), watch_only],
        [100],
    ),
)

# ---- the wallet password's copies -------------------------------------------


def copy(typed, salt, plain):
    key = hashlib.pbkdf2_hmac("sha256", typed.encode(), salt.encode(), 100_000)
    iv = hashlib.sha256(salt.encode()).digest()[:12]
    return struct.pack(">I", 12) + iv + AESGCM(key).encrypt(iv, plain.encode(), None)


blob("password-under-pin.bin", copy(PIN, "dash_wallet_pin_wallet_password_key", PASSWORD))
blob("password-under-phrase.bin", copy(WORDS_12, "dash_wallet_wallet_password_key", PASSWORD))
blob("pin-under-phrase.bin", copy(WORDS_12, "dash_wallet_ui_pin_key", PIN))
for name, words, coin in (("testnet-12", WORDS_12, 1), ("mainnet-24", WORDS_24, 5)):
    keys = [account(words, p) for p in ([HARDENED], [44 | HARDENED, coin | HARDENED, HARDENED])]
    print(name, *(f"{public.hex()} {code.hex()}" for public, code in keys), sep="\n  ")

# ---- DashSync's wallet lists ------------------------------------------------


def archive(ids, wide=False):
    objects = ["$null", {"NS.objects": [], "$class": None}]
    for i in ids:
        objects[1]["NS.objects"].append(plistlib.UID(len(objects)))
        objects.append(i)
    objects[1]["$class"] = plistlib.UID(len(objects))
    objects.append({"$classname": "NSMutableArray", "$classes": ["NSMutableArray", "NSArray", "NSObject"]})
    return plistlib.dumps(
        {
            "$version": 100000,
            "$archiver": "NSKeyedArchiver",
            "$top": {"root": plistlib.UID(1)},
            "$objects": objects,
        },
        fmt=plistlib.FMT_BINARY,
    )


blob("chain-list-two.bplist", archive(["9f3c21d7e0a45b18", "c0ffee00c0ffee00"]))
blob("chain-list-empty.bplist", archive([]))
# Over 14 entries a length takes its own number, and over 255 objects a reference two bytes.
blob("chain-list-300.bplist", archive(["%016x" % (i + 1) for i in range(300)]))
blob("chain-list-utf16.bplist", archive(["9f3c21d7e0a45b18", "wallet \u00e9 \U0001f511"]))

# ---- DataStore files --------------------------------------------------------


def prefs(values):
    out = b""
    for name, value in values.items():
        if isinstance(value, bool):
            body = num(1, int(value))
        elif isinstance(value, int):
            body = num(4, value)
        else:
            body = data(5, value)
        out += data(1, data(1, name) + data(2, body))
    return out


payment = {
    "txId": "ab" * 32,
    "tx": "0300000001",
    "paymentUrl": "https://pay.example/i/1",
    "paymentRequestId": None,
    "serviceName": "Example Shop",
    "createdAt": 1_796_000_000_000,
    "giftCard": True,
    "iconUrl": None,
    "abandoned": False,
    "watchExpired": False,
    "walletId": None,
    "feeDuffs": 226,
    "revision": 3,
    "orderId": None,
    "merchantName": None,
}
old = {k: payment[k] for k in ("tx", "paymentUrl", "serviceName", "createdAt")} | {"txId": "cd" * 32}
payments = [payment, old, payment | {"abandoned": True}, payment | {"txId": "short"}, 7]
blob("pending-payments.preferences_pb", prefs({"pending_payments": json.dumps(payments)}))
blob(
    "platform-identity.preferences_pb",
    prefs(
        {
            "creation_state": "CREDIT_FUNDING_TX_SENT",
            "username": "throwaway",
            "restoring": False,
            "asset_lock_txid": "12" * 32,
            "using_invite": True,
            "invite_link": "https://invitations.dashpay.io/applink?du=nobody&pk=not-a-key",
            "identity_balance": -5,
        }
    ),
)
