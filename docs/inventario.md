# Inventario de la API pública y el MCP

Corte de la API `b2bdb90` y del MCP 0.8.0 `ea20297`. Comparé los registros Fastify de `src/app.ts` con `docs/api/public-api.md`, `telecom.md`, `customer-webhooks.md` y las herramientas de `src/tools`. Se cuenta cada método y ruta una vez, sin preflight CORS. La última tabla distingue las rutas registradas que no son operaciones públicas de cliente. Para detectar cambios, ejecutar `node scripts/check-inventory.mjs` con ambos repos hermanos.

El diagnóstico refleja la versión inicial. OK significa que el agente ya puede elegir la operación por nombre y descripción. «Parcial» marca un problema de contrato o de uso. «Nombre», «Título» y «Descripción» señalan ambigüedades. Los alias usan la operación canónica para evitar duplicar envíos. `list_contacts` es local y solo lista contactos configurados, no una agenda de la organización.

Revisé también el explorador del panel (`79e9e64`, CustomerApiModule) y n8n (`025abe2`, Easyhook y EasyhookTrigger). Coinciden en separar controles de mensajes, consentimiento y suscripciones. Para historial manda el contrato del handler, que exige `phone_id` aunque el ejemplo del panel usa `from`. El trigger conserva su secreto por separado. Ninguna mejora del MCP requiere cambiar esas interfaces.

## Llave de organización (88)

| Método y ruta | MCP 0.8.0 | Diagnóstico |
| --- | --- | --- |
| `DELETE /v1/flows/:flowId` | `delete_flow` | OK |
| `DELETE /v1/media/:mediaAssetId` | `delete_media` | OK |
| `DELETE /v1/scheduled-messages/:scheduledMessageId` | `cancel_scheduled_message` | OK |
| `DELETE /v1/senders/:accountId` | — | Excluida por producto · desconexión destructiva en el portal |
| `DELETE /v1/webhooks/:hookId` | `delete_webhook` | Descripción · pausa reversible |
| `GET /v1/call-routing` | `get_call_routing` | OK |
| `GET /v1/calls/:callId/signaling` | `get_call_signaling` | OK |
| `GET /v1/calls/:callId` | `get_call` | OK |
| `GET /v1/consent/config` | `get_consent_config` | Parcial · selector |
| `GET /v1/consent/status` | `get_consent_status` | OK |
| `GET /v1/conversations/:contact/messages/wait` | `wait_for_message` | OK |
| `GET /v1/conversations/:contact/messages` | `get_recent_messages` | Descripción · adjuntos y tamaño |
| `GET /v1/conversations` | `list_conversations` | Parcial · cursor y filtro |
| `GET /v1/flows/:flowId/submissions` | `list_flow_submissions` | OK |
| `GET /v1/flows` | `list_flows` | OK |
| `GET /v1/me` | `get_account_info` | Título · permisos |
| `GET /v1/media/:mediaAssetId/download` | `download_media` | OK |
| `GET /v1/media` | `list_media` | OK |
| `GET /v1/scheduled-messages/:scheduledMessageId` | `get_scheduled_message` | OK |
| `GET /v1/senders/:accountId/health` | `get_sender_health` | OK |
| `GET /v1/senders` | `list_senders` | OK |
| `GET /v1/telecom/capabilities` | `get_telecom_capabilities` | OK |
| `GET /v1/telecom/numbers/available` | `search_available_numbers` | Parcial · tipos |
| `GET /v1/telecom/numbers` | `list_telecom_numbers` | OK |
| `GET /v1/templates` | `list_templates` | OK |
| `GET /v1/webhooks/:hookId/history-replays/:replayId` | `get_webhook_history_replay` | OK |
| `GET /v1/webhooks/:hookId` | `get_webhook` | OK |
| `GET /v1/webhooks/options` | `get_webhook_options` | Descripción · alcance de correo |
| `GET /v1/webhooks` | `list_webhooks` | OK |
| `GET /v1/whatsapp/calling/permissions` | `get_whatsapp_calling_permissions` | OK |
| `GET /v1/whatsapp/calling/settings` | `get_whatsapp_calling_settings` | OK |
| `PATCH /v1/call-routing` | `update_call_routing` | OK |
| `PATCH /v1/consent/config` | `update_consent_config` | Parcial · selector |
| `PATCH /v1/webhooks/:hookId` | `update_webhook_events` | OK |
| `PATCH /v1/whatsapp/calling/settings` | `update_whatsapp_calling_settings` | OK |
| `POST /v1/call-endpoints/:endpointId/token` | `issue_call_endpoint_token` | OK |
| `POST /v1/call-endpoints` | `register_call_endpoint` | OK |
| `POST /v1/calls/:callId/actions/accept` | `control_call` | Nombre · secuencia de acciones |
| `POST /v1/calls/:callId/actions/claim` | `control_call` | Nombre · secuencia de acciones |
| `POST /v1/calls/:callId/actions/decline` | `control_call` | Nombre · secuencia de acciones |
| `POST /v1/calls/:callId/actions/hangup` | `control_call` | Nombre · secuencia de acciones |
| `POST /v1/calls/:callId/actions/pre-accept` | `control_call` | Nombre · secuencia de acciones |
| `POST /v1/calls` | `start_call` | OK |
| `POST /v1/consent/enable` | `enable_consent` | Parcial · selector |
| `POST /v1/consent` | `send_consent_flow`, `record_consent` | OK |
| `POST /v1/email/actions` | `email_action` | Nombre · estado del correo |
| `POST /v1/email/drafts/:draftId/send` | `send_email_draft` | OK |
| `POST /v1/email/drafts` | `save_email_draft` | OK |
| `POST /v1/flows/:flowId/publish` | `publish_flow` | OK |
| `POST /v1/flows/sync` | `sync_flows` | OK |
| `POST /v1/flows` | `create_flow` | OK |
| `POST /v1/live-chat/app/conversations` | `create_live_chat_conversation` | OK |
| `POST /v1/live-chat/identity-tokens` | `create_live_chat_identity_token` | OK |
| `POST /v1/media` | `upload_media` | OK |
| `POST /v1/messages/channel/media/upload` | — | Falta |
| `POST /v1/messages/channel/media` | `send_media` | Alias canónico |
| `POST /v1/messages/channel/text` | `send_text` | Alias canónico |
| `POST /v1/messages/email/forward` | `forward_email` | OK |
| `POST /v1/messages/email` | `send_email` | OK |
| `POST /v1/messages/flow` | `send_flow` | OK |
| `POST /v1/messages/humanized-text` | `send_text` | Descripción · canales y ventana |
| `POST /v1/messages/interactive` | `send_interactive` | OK |
| `POST /v1/messages/media` | `send_media` | Descripción · origen del archivo |
| `POST /v1/messages/quick-replies` | `send_quick_replies` | OK |
| `POST /v1/messages/reaction` | `react_to_message` | OK |
| `POST /v1/messages/read` | `mark_message_read` | Parcial · falta to |
| `POST /v1/messages/reply` | `reply_to_message` | OK |
| `POST /v1/messages/send` | `send_text` | Alias canónico |
| `POST /v1/messages/sms` | `send_text` | Alias canónico |
| `POST /v1/messages/template` | `send_template` | Descripción · parámetros |
| `POST /v1/messages/text` | `send_text` | Descripción · canales y ventana |
| `POST /v1/messages/typing` | `show_typing` | Parcial · falta to |
| `POST /v1/onboarding/sessions/send` | `send_onboarding_link` | Parcial · caducidad y metadatos |
| `POST /v1/onboarding/sessions` | `create_onboarding_url` | Parcial · caducidad y metadatos |
| `POST /v1/telecom/numbers/orders` | — | Excluida por producto · compra con cargo recurrente en el portal |
| `POST /v1/templates/classify` | `check_template_category` | OK |
| `POST /v1/templates/delete` | `delete_template` | OK |
| `POST /v1/templates/media` | `upload_template_media` | OK |
| `POST /v1/templates/sync` | `sync_templates` | OK |
| `POST /v1/templates` | `create_template` | OK |
| `POST /v1/webhooks/:hookId/history-replays` | `start_webhook_history_replay` | OK |
| `POST /v1/webhooks/:hookId/pause` | — | Falta |
| `POST /v1/webhooks/:hookId/replay` | `replay_webhook_deliveries` | Descripción · fallos vs historial |
| `POST /v1/webhooks/:hookId/resume` | — | Falta |
| `POST /v1/webhooks` | `create_webhook` | OK |
| `POST /v1/whatsapp/calling/permissions` | `request_whatsapp_calling_permission` | OK |
| `PUT /v1/contacts` | `upsert_contact` | OK |
| `PUT /v1/email/drafts/:draftId` | `save_email_draft` | OK |

## Sesión pública (16)

| Método y ruta | MCP 0.8.0 | Diagnóstico |
| --- | --- | --- |
| `GET /v1/live-chat/sessions/current/conversations/:conversationId/messages` | — | Falta |
| `GET /v1/live-chat/sessions/current/conversations/:conversationId/state` | — | Falta |
| `GET /v1/live-chat/sessions/current/conversations` | — | Falta |
| `GET /v1/live-chat/sessions/current/media/:mediaAssetId` | — | Falta |
| `GET /v1/live-chat/sessions/current/messages` | — | Falta |
| `GET /v1/live-chat/sessions/current/state` | — | Falta |
| `GET /v1/onboarding/sessions/:token` | — | Falta |
| `POST /v1/live-chat/sessions/current/actions` | — | Falta |
| `POST /v1/live-chat/sessions/current/conversations/:conversationId/actions` | — | Falta |
| `POST /v1/live-chat/sessions/current/conversations/:conversationId/messages` | — | Falta |
| `POST /v1/live-chat/sessions/current/messages` | — | Falta |
| `POST /v1/live-chat/sessions/refresh` | — | Falta |
| `POST /v1/live-chat/sessions` | — | Falta |
| `POST /v1/onboarding/sessions/:token/complete` | — | Falta |
| `POST /v1/onboarding/sessions/:token/connect` | — | Falta |
| `POST /v1/onboarding/sessions/:token/oauth/start` | — | Falta |

## Fuera del contrato (89)

| Método y ruta | MCP 0.8.0 | Diagnóstico |
| --- | --- | --- |
| `DELETE /v1/hooks/:hookId` | — | Admin / portal |
| `DELETE /v1/integrations/chatwoot/:integrationId` | — | Admin / portal |
| `DELETE /v1/whatsapp/flows/:flowId` | — | Admin / portal |
| `GET /v1/api-keys` | — | Admin / portal |
| `GET /v1/channels/gmail/oauth/callback` | — | Callback / proveedor |
| `GET /v1/channels/google-business-profile/oauth/callback` | — | Cerrada / proveedor |
| `GET /v1/channels/google-business-profile/pending` | — | Cerrada / proveedor |
| `GET /v1/channels/mercadolibre/oauth/callback` | — | Callback / proveedor |
| `GET /v1/channels/outlook/oauth/callback` | — | Callback / proveedor |
| `GET /v1/channels/tiktok/oauth/callback` | — | Callback / proveedor |
| `GET /v1/comments` | — | Cerrada / proveedor |
| `GET /v1/hooks/:hookId/history-replays/:replayId` | — | Admin / portal |
| `GET /v1/hooks/options` | — | Admin / portal |
| `GET /v1/hooks` | — | Admin / portal |
| `GET /v1/integrations/chatwoot/:integrationId/imports` | — | Admin / portal |
| `GET /v1/integrations/chatwoot` | — | Admin / portal |
| `GET /v1/integrations/supabase/oauth/callback` | — | Callback / proveedor |
| `GET /v1/meta/messaging/webhook` | — | Callback / proveedor |
| `GET /v1/meta/whatsapp/phones/coexistence-sync/status` | — | Admin / portal |
| `GET /v1/meta/whatsapp/phones/profile` | — | Admin / portal |
| `GET /v1/meta/whatsapp/webhook` | — | Callback / proveedor |
| `GET /v1/reviews/summary` | — | Cerrada / proveedor |
| `GET /v1/reviews` | — | Cerrada / proveedor |
| `GET /v1/whatsapp/consent/config` | — | Admin / portal |
| `GET /v1/whatsapp/flows/:flowId/submissions` | — | Admin / portal |
| `GET /v1/whatsapp/flows` | — | Admin / portal |
| `PATCH /v1/api-keys/:keyId` | — | Admin / portal |
| `PATCH /v1/hooks/:hookId` | — | Admin / portal |
| `PATCH /v1/whatsapp/consent/config` | — | Admin / portal |
| `POST /v1/api-keys/:keyId/revoke` | — | Admin / portal |
| `POST /v1/api-keys` | — | Admin / portal |
| `POST /v1/billing/stripe/webhook` | — | Callback / proveedor |
| `POST /v1/channels/disconnect` | — | Admin / portal |
| `POST /v1/channels/gmail/oauth/start` | — | Admin / portal |
| `POST /v1/channels/gmail/watch/renew-all` | — | Admin / portal |
| `POST /v1/channels/gmail/watch/renew` | — | Admin / portal |
| `POST /v1/channels/gmail/webhook` | — | Callback / proveedor |
| `POST /v1/channels/google-business-profile/locations/connect` | — | Cerrada / proveedor |
| `POST /v1/channels/google-business-profile/oauth/start` | — | Cerrada / proveedor |
| `POST /v1/channels/google-business-profile/webhook` | — | Cerrada / proveedor |
| `POST /v1/channels/imap-smtp/connect` | — | Admin / portal |
| `POST /v1/channels/mercadolibre/oauth/start` | — | Admin / portal |
| `POST /v1/channels/mercadolibre/webhook` | — | Callback / proveedor |
| `POST /v1/channels/messenger/connect` | — | Admin / portal |
| `POST /v1/channels/outlook/oauth/start` | — | Admin / portal |
| `POST /v1/channels/outlook/webhook` | — | Callback / proveedor |
| `POST /v1/channels/telegram/connect` | — | Admin / portal |
| `POST /v1/channels/telegram/webhook/:channelId` | — | Callback / proveedor |
| `POST /v1/channels/tiktok/oauth/start` | — | Admin / portal |
| `POST /v1/channels/tiktok/webhook` | — | Callback / proveedor |
| `POST /v1/comments/:commentId/reply` | — | Cerrada / proveedor |
| `POST /v1/hooks/:hookId/history-replays` | — | Admin / portal |
| `POST /v1/hooks/:hookId/pause` | — | Admin / portal |
| `POST /v1/hooks/:hookId/replay` | — | Admin / portal |
| `POST /v1/hooks/:hookId/resume` | — | Admin / portal |
| `POST /v1/hooks` | — | Admin / portal |
| `POST /v1/inbox/media/upload` | — | Admin / portal |
| `POST /v1/inbox/message-control` | — | Admin / portal |
| `POST /v1/integrations/chatwoot/:integrationId/imports` | — | Admin / portal |
| `POST /v1/integrations/chatwoot/events/:integrationId/:token` | — | Callback / proveedor |
| `POST /v1/integrations/chatwoot/webhook/:integrationId/:token` | — | Callback / proveedor |
| `POST /v1/integrations/chatwoot` | — | Admin / portal |
| `POST /v1/integrations/supabase/auth/send-sms/:integrationId` | — | Callback / proveedor |
| `POST /v1/meta/messaging/webhook` | — | Callback / proveedor |
| `POST /v1/meta/whatsapp/connections/adopt` | — | Admin / portal |
| `POST /v1/meta/whatsapp/flows/data` | — | Callback / proveedor |
| `POST /v1/meta/whatsapp/phones/coexistence-sync/resume` | — | Admin / portal |
| `POST /v1/meta/whatsapp/phones/coexistence-sync` | — | Admin / portal |
| `POST /v1/meta/whatsapp/phones/disconnect` | — | Admin / portal |
| `POST /v1/meta/whatsapp/phones/profile` | — | Admin / portal |
| `POST /v1/meta/whatsapp/phones/register` | — | Admin / portal |
| `POST /v1/meta/whatsapp/phones/sync` | — | Admin / portal |
| `POST /v1/meta/whatsapp/signup/complete` | — | Admin / portal |
| `POST /v1/meta/whatsapp/webhook` | — | Callback / proveedor |
| `POST /v1/providers/telnyx/webhook` | — | Callback / proveedor |
| `POST /v1/team/media/upload` | — | Admin / portal |
| `POST /v1/wallet/topups/stripe/checkout` | — | Admin / portal |
| `POST /v1/whatsapp/consent/enable` | — | Admin / portal |
| `POST /v1/whatsapp/flows/:flowId/publish` | — | Admin / portal |
| `POST /v1/whatsapp/flows/sync` | — | Admin / portal |
| `POST /v1/whatsapp/flows` | — | Admin / portal |
| `POST /v1/whatsapp/messages/template` | — | Admin / portal |
| `POST /v1/whatsapp/messages/text` | — | Admin / portal |
| `POST /v1/whatsapp/templates/classify` | — | Admin / portal |
| `POST /v1/whatsapp/templates/delete` | — | Admin / portal |
| `POST /v1/whatsapp/templates/media` | — | Admin / portal |
| `POST /v1/whatsapp/templates/sync` | — | Admin / portal |
| `POST /v1/whatsapp/templates` | — | Admin / portal |
| `PUT /v1/reviews/:reviewId/reply` | — | Cerrada / proveedor |

## Criterios de diseño

- Conservar los nombres publicados. Aclarar en títulos y descripciones que `email_action` cambia el estado y que `control_call` coordina la toma, aceptación y cierre de la llamada. Explicar cuándo elegir plantilla, texto libre o respuesta, y cuándo reintentar fallos en vez de reenviar historial.
- Enviar el destinatario validado en lectura y escritura. Mantener los cursores opacos, filtrar la lista permitida antes de mostrar resultados y evitar perder filas al recortar. Dar ejemplos utilizables y conservar los errores originales.
- Mantener las credenciales de visitante y de alta separadas de la llave de organización. La autenticación interactiva de los proveedores corresponde al titular. El servidor nunca debe aceptar un tenant arbitrario.

## Cobertura incorporada después de 0.8.0

| Operación que faltaba | Herramienta |
| --- | --- |
| Suspender o reactivar entregas | `pause_webhook`, `resume_webhook` |
| Subir y enviar un archivo temporal | `send_channel_file` |
| Abrir sesión de alta, iniciar OAuth, conectar o terminar registro | `get_onboarding_session`, `start_onboarding_oauth`, `connect_onboarding_channel`, `complete_whatsapp_signup` |
| Crear y renovar sesión de visitante | `start_live_chat_session`, `refresh_live_chat_session` |
| Listar chats y descargar adjuntos | `list_live_chat_conversations`, `download_live_chat_media` |
| Consultar estado, leer, enviar y actuar en soporte o conversación de aplicación | `get_live_chat_state`, `get_live_chat_messages`, `send_live_chat_message`, `update_live_chat_message` con `conversation_id` opcional |

La configuración de sesiones figura en el README. Los ejemplos de entrada están en los esquemas de `tools/list`. El filtro de conversación busca por contacto o asunto dentro de la página. La paginación del MCP respeta el cursor de la API y solo almacena el excedente local ya autorizado.

De las 104 rutas públicas, el MCP cubre 98 directamente y cuatro mediante sus operaciones canónicas. Hay 90 herramientas entre todas las configuraciones, incluida la consulta local de contactos.

## Exclusiones de producto

Benjamin reservó dos operaciones para el portal. Desconectar un remitente interrumpe el canal y puede desconectar integraciones asociadas. Comprar un número genera un cargo inicial y pagos recurrentes. El MCP no ofrece ninguna de las dos acciones, incluso con una llave de organización sin restricciones. Siguen disponibles las consultas de estado con `get_sender_health` y las cotizaciones con `search_available_numbers`.
