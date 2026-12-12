export declare const TRACE: string;
export declare const NOW: string;
export declare function seedRequests(opts?: { more?: number }): any[];
export interface FakeReply {
  status: number;
  headers: Record<string, string>;
  body: string;
}
export interface IntegrationFake {
  requests: any[];
  canRetry: boolean;
  canMap: boolean;
  state: { requests: any[]; canRetry: boolean; canMap: boolean };
  log: { method: string; path: string; query: URLSearchParams; headers: { ifMatch: string | null; idempotencyKey: string | null }; body: any }[];
  failures: { match: RegExp; response: FakeReply }[];
  handle(req: { method: string; url: string; headers?: Record<string, string> | Headers | any; body?: string }): FakeReply;
  requestById(id: string): any;
}
export declare function createIntegrationFake(opts?: { requests?: any[]; canRetry?: boolean; canMap?: boolean }): IntegrationFake;
