# Changelog

## 0.7.2

- Explain how to resolve `sender_not_allowed` by checking `EASYHOOK_FROM` and the API key’s allowed senders. Preserve the original HTTP status, request ID and delivery diagnostics without retrying with another sender.
