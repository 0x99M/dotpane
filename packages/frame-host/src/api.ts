// What FrameHost needs from the web app's API client. The web client (T-13) implements it over
// `/api/v1/proxy` and `/api/v1/instances/:id/storage`; failures carry the problem's ErrorCode.
import type {
  AlertParams,
  AlertResult,
  ErrorCode,
  JsonValue,
  ProxyRequest,
  ProxyResponse,
} from '@dotpane/shared';

export interface HostApi {
  proxy(request: ProxyRequest): Promise<ProxyResponse>;
  storage: {
    /** undefined when the key doesn't exist. */
    get(instanceId: string, key: string): Promise<JsonValue | undefined>;
    set(instanceId: string, key: string, value: JsonValue): Promise<void>;
    remove(instanceId: string, key: string): Promise<void>;
    keys(instanceId: string): Promise<string[]>;
  };
  /**
   * dash.alert from a placed pane (FR-19). Absent where alerts aren't sent (a read-only link):
   * the pane gets FORBIDDEN.
   */
  alert?(instanceId: string, alert: AlertParams): Promise<AlertResult>;
}

/** Thrown by a HostApi implementation for an API problem response. */
export class HostApiError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'HostApiError';
    this.code = code;
  }
}
