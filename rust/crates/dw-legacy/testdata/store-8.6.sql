-- Documents/store.db of the official iOS wallet 8.6: no swaps, fewer gift card columns.
CREATE TABLE tx_userinfo (txHash BLOB PRIMARY KEY, taxCategory int, rate INT NULL, rateCurrencyCode VARCHAR(3) NULL, rateMaximumFractionDigits INT NULL, timestamp BIGINT NULL, memo TEXT NULL, service TEXT NULL, customIconId BLOB NULL);
CREATE TABLE "gift_cards" ("txId" BLOB PRIMARY KEY NOT NULL, "merchantName" TEXT NOT NULL, "merchantUrl" TEXT, "price" TEXT NOT NULL, "number" TEXT, "pin" TEXT, "barcodeValue" TEXT, "barcodeFormat" TEXT, "note" TEXT);
