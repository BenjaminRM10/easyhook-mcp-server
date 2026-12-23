# Changelog

## 0.9.0 (draft, pending approval)

- Discover the right tool from its title, usage guidance and example inputs. Failures include a corrective hint and the next tool where applicable. Easyhook error codes and request IDs remain available.
- Search conversation pages by contact or subject, filter messages for attachments and download a PDF by media ID. Long text is previewed by default. Use `verbose: true` for full text and follow `pagination.next_cursor` even after an empty filtered page.
- Pause and resume webhook deliveries without deleting the subscription. Send a temporary Messenger or Instagram attachment with `send_channel_file`.
- Select a WhatsApp business account by sender, phone ID or WABA ID where supported. Locked senders and contact allowlists still apply. Flow management uses the local ID returned by `list_flows`.
- Inspect hosted onboarding sessions and start OAuth. Optional connection completion uses an owner-provided local file. Live Chat visitor tools require a configured widget and origin. Use one process per visitor.
- The 90 tools across configurations cover 98 customer routes directly and four via canonical operations. Sender disconnection and number purchases stay in the portal. No new configuration is required for existing workflows.

## 0.8.0

- Expand MCP coverage to the full Easyhook customer public API (75 tools in organization mode, 74 in allowlist mode):
  - **Account & Contacts**: `get_account_info` (`GET /v1/me`), `upsert_contact` (`PUT /v1/contacts`), and `get_sender_health` in both modes.
  - **Messaging & Scheduled**: `send_quick_replies`, `get_scheduled_message`, `cancel_scheduled_message`, plus `idempotency_key`, `channel`, `expires_at`, `client_reference`, dynamic template `media`, and `from` override in organization mode.
  - **Media & Attachments**: `download_media` (saves PDFs/documents/media to disk, strips `Authorization` on cross-origin signed redirects, returns inline MCP image blocks for images <=4 MB), `upload_media` (accepts local `file_path` or `file_base64`), and `delete_media`.
  - **WhatsApp Flows**: `create_flow`, `publish_flow`, `delete_flow`, `sync_flows`, and `list_flow_submissions` (filtered in allowlist mode).
  - **WhatsApp Templates**: `sync_templates`, `upload_template_media` (`source_url`, `file_path`, or `file_base64`), and `delete_template`.
  - **Webhooks**: `list_webhooks`, `get_webhook`, `get_webhook_options`, `create_webhook`, `update_webhook_events`, `delete_webhook`, `replay_webhook_deliveries`, `start_webhook_history_replay`, and `get_webhook_history_replay`.
  - **Consent**: `get_consent_status`, `record_consent` (WhatsApp and voice), `get_consent_config`, `update_consent_config`, and `enable_consent`.
  - **Email**: `send_email`, `forward_email`, `email_action`, `save_email_draft`, and `send_email_draft`.
  - **Telecom & Calling**: `get_telecom_capabilities`, `list_telecom_numbers`, `search_available_numbers`, `get_call_routing`, `update_call_routing`, `get_whatsapp_calling_settings`, `update_whatsapp_calling_settings`, `get_whatsapp_calling_permissions`, `request_whatsapp_calling_permission`, `start_call`, `get_call`, `get_call_signaling`, `control_call`, `register_call_endpoint`, and `issue_call_endpoint_token`.
  - **Live Chat**: `create_live_chat_identity_token` and `create_live_chat_conversation`.
- Agent-first design: server `instructions`, MCP tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), strict Zod schemas with descriptive parameters, compact JSON responses with `pagination` and summary projections (`body_text`/`header_format` for templates, `screen_ids` for Flows, plus `verbose: true`), and self-correcting error `hint` + `next_tool` fields while preserving Easyhook's normalized error responses verbatim.
- Multi-sender & multichannel ergonomics: preserve non-phone senders (email, Telegram handles, Meta/TikTok/Mercado Libre IDs) and allow omitting `EASYHOOK_FROM` or passing `from` per call in `organization` mode (use `EASYHOOK_LOCK_SENDER=true` to lock `from`).
- Read MCP server version dynamically from `package.json`.

## 0.7.2

- Explain how to resolve `sender_not_allowed` by checking `EASYHOOK_FROM` and the API key’s allowed senders. Preserve the original HTTP status, request ID and delivery diagnostics without retrying with another sender.
