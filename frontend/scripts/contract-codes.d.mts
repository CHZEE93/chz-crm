export declare const BACKEND_SRC: string;
export declare const API_DOC: string;
export declare function backendCodes(): { field: string[]; response: string[]; nextActions: string[] };
export declare function docCodes(): {
  statusTable: string[];
  conflict: string[];
  nextActions: string[];
  business422: string[];
  common: { response: string[]; field: string[] };
};
