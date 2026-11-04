export const ADMIN_TOKEN_CHECKER = 'ADMIN_TOKEN_CHECKER';

export interface AdminTokenState {
  tokenVersion: number;
  status: string;
}

export interface AdminTokenChecker {
  getState(adminId: string): Promise<AdminTokenState | null>;
}
