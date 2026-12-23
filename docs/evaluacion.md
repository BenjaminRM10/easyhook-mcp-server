# Evaluación de uso por un agente

El 23 de diciembre de 2026 un agente en contexto separado recibió solo [diez tareas](tareas.md) y acceso al cliente interactivo. No leyó la implementación ni llamó a la API. Descubrió el catálogo por MCP y usó el servidor compilado por stdio. La API de prueba solo escucha en loopback, con contactos, mensajes, precios y archivos sintéticos. El cliente compara los bytes del PDF y el simulador comprueba los campos de cada operación y los cambios de estado.

**Resultado observado** — 10 de 10 tareas verificadas, 25 llamadas a herramientas, sin fallos ni reintentos. No se cobró, envió ni compró nada real. La evaluación mide una ejecución de selección de herramientas, no la preferencia estadística de otros agentes ni la entrega de un proveedor.

| Tarea | Herramientas en orden | Evidencia |
| --- | --- | --- |
| 1. Remitente | `get_account_info` → `list_senders` → `get_sender_health` | WhatsApp conectado |
| 2. Plantilla | `list_contacts` → `list_templates` → `get_consent_status` → `send_template` | Consentimiento de servicio y confirmación simulada para el pedido 42 |
| 3. Factura | `list_conversations` → `get_recent_messages` → `download_media` | Hilo correcto y archivo temporal idéntico |
| 4. Programación | `list_conversations` → `send_text` → `get_scheduled_message` → `cancel_scheduled_message` | Hora UTC correcta y estado cancelado |
| 5. CRM | `list_webhooks` → `pause_webhook` → `resume_webhook` | La misma suscripción volvió a activa |
| 6. Borrador | `save_email_draft` → `save_email_draft` | Mismo identificador, sin envío |
| 7. Catálogo | `list_media` → `send_media` | Referencia reutilizable y confirmación simulada |
| 8. Citas | `list_flows` → `list_flow_submissions` | Horario obtenido mediante el identificador local |
| 9. Cotización | `search_available_numbers` | 48 MXN hoy y 90 MXN al mes en el simulador, sin compra |
| 10. Alta | `create_onboarding_url` | Telegram en español, 900 segundos, sin envío |

El agente señaló que `flow_id` en las entradas de administración podía confundirse con el campo del mismo nombre devuelto por Meta. Los esquemas ahora indican que debe copiarse `list_flows.id`. También detectó que al salir de la terminal interactiva se requería EOF adicional. Se corrigió el cierre de la entrada estándar.

Para repetir la evaluación, compilar con `pesado npm run build`, ejecutar `npm run evaluate` y seguir las tareas sin consultar la tabla de resultados. El proceso debe terminar con código 0 y las diez tareas verificadas. La prueba separada `pesado npm run test:local-api` valida los handlers reales con dependencias locales.
