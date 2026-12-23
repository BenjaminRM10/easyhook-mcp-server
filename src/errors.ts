export class EasyhookApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly payload: unknown,
  ) {
    const code = readErrorCode(payload);
    super(
      status === 403 && code === "sender_not_allowed"
        ? "sender_not_allowed (403) · This key cannot use that number or channel. Check EASYHOOK_FROM and the key’s permitted senders in Easyhook."
        : code
          ? `${code} (${status})`
          : `Easyhook API request failed with status ${status}`,
    );
    this.name = "EasyhookApiError";
  }
}

export interface FormattedToolError {
  error: string;
  status?: number;
  hint: string;
  next_tool?: string;
  response?: unknown;
}

export function formatToolError(error: unknown): FormattedToolError {
  if (error instanceof EasyhookApiError) {
    const code = readErrorCode(error.payload);
    const guidance = apiErrorGuidance(code, error.status, error.payload);
    return {
      error: error.message,
      status: error.status,
      hint: guidance.hint,
      ...(guidance.nextTool ? { next_tool: guidance.nextTool } : {}),
      response: error.payload,
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  const guidance = localErrorGuidance(message);
  return {
    error: message,
    hint: guidance.hint,
    ...(guidance.nextTool ? { next_tool: guidance.nextTool } : {}),
  };
}

function apiErrorGuidance(
  code: string | null,
  status: number,
  payload: unknown,
): { hint: string; nextTool?: string } {
  switch (code) {
    case "missing_required_fields": {
      const fields = isRecord(payload) ? payload.required ?? payload.fields : undefined;
      return { hint: Array.isArray(fields)
        ? `Check required fields or alternatives: ${fields.join(", ")}. Use the tool schema example for the correct shape.`
        : "Compare your inputs with the tool schema example. Supply a sender and all fields required for the chosen action." };
    }
    case "invalid_before":
      return { hint: "Copy pagination.next_cursor into before unchanged for the same sender, contact and filters." };
    case "invalid_live_chat_session":
      return { hint: "Rotate the visitor session with refresh_live_chat_session.", nextTool: "refresh_live_chat_session" };
    case "invalid_live_chat_refresh":
      return { hint: "Start a new visitor session for the configured origin.", nextTool: "start_live_chat_session" };
    case "webhook_not_found":
      return { hint: "Check the subscription id and status. History replay requires an active webhook.", nextTool: "list_webhooks" };
    case "sender_not_allowed":
      return {
        hint: "This API key cannot use that sender or channel. Inspect permitted senders or check EASYHOOK_FROM and API key sender restrictions in Easyhook Portal -> API.",
        nextTool: "get_account_info",
      };
    case "invalid_api_key":
    case "invalid_api_key_or_scope":
      return {
        hint: "API key is missing, invalid, revoked, or lacks required scopes. Verify EASYHOOK_API_KEY and call get_account_info to inspect scopes.",
        nextTool: "get_account_info",
      };
    case "missing_required_scope":
    case "insufficient_api_scope":
      return {
        hint: "The API key does not have the required scope listed in response.required_scopes or response.required_any. Update the key scopes in Easyhook Portal -> API.",
        nextTool: "get_account_info",
      };
    case "ambiguous_sender": {
      const channels = isRecord(payload) && Array.isArray(payload.available_channels)
        ? payload.available_channels.join(", ")
        : "whatsapp, sms";
      return {
        hint: `This sender belongs to multiple channels (${channels}). Retry with an explicit 'channel' parameter (or set EASYHOOK_CHANNEL).`,
      };
    }
    case "phone_not_found":
    case "channel_or_phone_not_found":
    case "sender_not_found":
    case "email_channel_not_found":
    case "whatsapp_phone_not_found":
    case "voice_sender_not_found":
      return {
        hint: "Sender was not found in this organization. Call list_senders to see connected account_id and address values.",
        nextTool: "list_senders",
      };
    case "customer_service_window_closed":
    case "scheduled_customer_service_window_closed":
      return {
        hint: "The 24-hour WhatsApp customer-service window is closed. Call list_templates and use send_template with an APPROVED template instead.",
        nextTool: "list_templates",
      };
    case "opt_in_required":
      return {
        hint: "Business-initiated template messages require recorded opt-in. Call send_consent_flow (if window is open and consent is enabled) or record_consent with auditable evidence.",
        nextTool: "get_consent_status",
      };
    case "recipient_opted_out":
      return {
        hint: "This contact has opted out. Do not send business-initiated templates until they opt back in. Check consent state with get_consent_status.",
        nextTool: "get_consent_status",
      };
    case "consent_not_enabled":
      return {
        hint: "Managed WABA consent Flows are not enabled yet. Call enable_consent first, or use record_consent to log externally collected opt-in evidence.",
        nextTool: "enable_consent",
      };
    case "consent_evidence_required":
      return {
        hint: "Provide a non-empty 'evidence' object documenting how and when the contact gave consent (e.g. form_id, source_url, accepted_at).",
      };
    case "template_not_approved":
      return {
        hint: "This template is not APPROVED by Meta yet. Call sync_templates to refresh its status or list_templates to pick an APPROVED template.",
        nextTool: "sync_templates",
      };
    case "phone_or_template_not_found":
      return {
        hint: "Template not found for this sender's WABA. Call list_templates (or sync_templates) to verify the exact template_name and language.",
        nextTool: "list_templates",
      };
    case "flow_not_published":
      return {
        hint: "WhatsApp Flows must be published before sending. Call publish_flow with the local flow_id first.",
        nextTool: "publish_flow",
      };
    case "phone_or_flow_not_found":
      return {
        hint: "Flow not found for this sender's WABA. Call list_flows (or sync_flows) to check available flow names and local IDs.",
        nextTool: "list_flows",
      };
    case "sender_waba_mismatch":
      return {
        hint: "The supplied sender and waba_id resolve to different WABAs. Pass only 'from' so Easyhook derives the exact WABA automatically.",
      };
    case "insufficient_balance":
      return {
        hint: "The organization wallet does not have enough balance for this operation. Recharge the wallet in Easyhook Portal before retrying.",
      };
    case "media_asset_not_found":
      return {
        hint: "Media asset ID was not found in this organization. Pass message.media.media_asset_id (or asset_id) from get_recent_messages—not Meta's raw message.media.id—or call list_media for reusable assets.",
        nextTool: "list_media",
      };
    case "media_name_already_exists":
      return {
        hint: "A reusable media asset with this name already exists. Choose a different name or delete the existing asset with delete_media.",
        nextTool: "list_media",
      };
    case "invalid_media_url":
      return {
        hint: "Use a credential-free public HTTPS URL, or upload the file first with upload_media and send it via media_name.",
        nextTool: "upload_media",
      };
    case "webhook_not_found":
      return {
        hint: "Webhook ID was not found in this organization. Call list_webhooks to inspect existing webhook IDs.",
        nextTool: "list_webhooks",
      };
    case "invalid_hook_url":
    case "invalid_webhook_scope":
    case "invalid_provider":
    case "invalid_scope_type":
      return {
        hint: "Call get_webhook_options first to inspect valid providers, events, scope_types, and scope_identifiers, and ensure the webhook URL is public HTTPS.",
        nextTool: "get_webhook_options",
      };
    case "scheduled_message_not_found":
      return {
        hint: "Verify the scheduled_message_id returned when the message was scheduled.",
      };
    case "scheduled_message_not_cancellable":
      return {
        hint: "This scheduled message has already started processing, been sent, failed, or been cancelled. Call get_scheduled_message to inspect its final state.",
        nextTool: "get_scheduled_message",
      };
    case "provider_contact_write_unsupported":
      return {
        hint: "Meta does not support writing to the WhatsApp Business App address book. Retry upsert_contact with target='easyhook' to update Easyhook-local contact metadata.",
      };
    case "telecom_price_changed":
    case "telecom_number_no_longer_available":
      return { hint: "Refresh availability and prices. Obtain a new owner approval before any purchase.", nextTool: "search_available_numbers" };
    case "invalid_country_code":
      return {
        hint: "Pass a supported two-letter ISO country code from response.allowed_values (e.g. US, CA, MX).",
      };
    case "too_many_active_waits":
      return {
        hint: "Easyhook allows at most 2 concurrent wait_for_message calls per API key. Wait a few seconds before starting another wait.",
      };
    case "idempotency_key_reused_with_different_request":
      return {
        hint: "Use a fresh idempotency_key for a different logical payload; only reuse the same key when retrying the exact same operation.",
      };
    case "voice_ai_consent_required":
      return {
        hint: "Outbound AI calls require prior explicit voice opt-in. Call record_consent with channel='voice', status='opt_in', captured_at, and evidence first.",
        nextTool: "record_consent",
      };
    case "operation_not_supported":
      return {
        hint: "This channel does not support that operation. Check response.supported_providers and use a compatible tool/channel.",
      };
    default:
      if (status === 400) {
        return { hint: "Check required fields and parameter formats in response, then retry with corrected arguments." };
      }
      if (status === 401) {
        return { hint: "Authentication failed. Check EASYHOOK_API_KEY.", nextTool: "get_account_info" };
      }
      if (status === 402) {
        return { hint: "Insufficient organization wallet balance. Recharge in Easyhook Portal before retrying." };
      }
      if (status === 403) {
        return { hint: "Forbidden for this API key or sender. Call get_account_info to inspect key scopes and allowed senders.", nextTool: "get_account_info" };
      }
      if (status === 404) {
        return { hint: "Resource not found in this organization. Verify the ID using the corresponding list_* tool." };
      }
      if (status === 429) {
        return { hint: "Rate limited by Easyhook or provider. Wait briefly before retrying with the same idempotency_key." };
      }
      if (status >= 500) {
        return { hint: "Transient server or provider error. Check response.retryable and response.delivery_state before retrying." };
      }
      return { hint: "Inspect the preserved Easyhook response object to resolve the error before retrying." };
  }
}

function localErrorGuidance(message: string): { hint: string; nextTool?: string } {
  if (message.startsWith("recipient_not_allowed")) {
    return {
      hint: "This MCP is in allowlist mode. Call list_contacts to see permitted names and addresses.",
      nextTool: "list_contacts",
    };
  }
  if (message.startsWith("invalid_recipient")) {
    return {
      hint: "Provide a valid international phone number (7-15 digits, e.g. 5215551234567), a configured contact name from list_contacts, or a valid channel recipient ID.",
      nextTool: "list_contacts",
    };
  }
  if (message.startsWith("missing_sender")) {
    return {
      hint: "Call list_senders to discover connected senders and pass 'from', or set EASYHOOK_FROM in the MCP environment.",
      nextTool: "list_senders",
    };
  }
  if (message.startsWith("sender_locked")) {
    return {
      hint: "Omit the 'from' parameter so the tool uses the configured EASYHOOK_FROM sender.",
    };
  }
  if (message.startsWith("humanized_delivery_cannot_be_scheduled")) {
    return {
      hint: "Use delivery='standard' when scheduling with 'at', or omit 'at' to send humanized text immediately.",
    };
  }
  if (message.includes("AbortError") || message.includes("TimeoutError") || message.includes("aborted")) {
    return {
      hint: "Request timed out. For writes, check state (e.g. get_scheduled_message or get_recent_messages) and reuse the same idempotency_key before retrying.",
    };
  }
  return { hint: "Fix the input parameter described in the error message and retry." };
}

function readErrorCode(payload: unknown): string | null {
  if (isRecord(payload) && typeof payload.error === "string" && payload.error.trim()) {
    return payload.error.trim();
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
