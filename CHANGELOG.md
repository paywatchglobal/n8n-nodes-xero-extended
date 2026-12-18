# Changelog

## 1.1.0 - 2026-12-18

### Added
- Bank Transactions → Update: `POST /BankTransactions/{BankTransactionID}` with the full line item set (UI or JSON input, as on Create) and optional date, reference, status and line amount types. Contact, bank account and type are not sent, so they stay as they are. An empty line item set is refused before anything is sent. Available to AI agents through the node's tool form like every other operation.
- Tests (`npm test`, Node's built-in test runner over the compiled node).

### Changed
- Xero validation errors (HTTP 400 `ValidationException`) on every operation now report Xero's own messages. Edits to a reconciled transaction read "Xero refused the edit: the transaction is reconciled".

## 1.0.6

- Fix duplicate bank transactions on create.
