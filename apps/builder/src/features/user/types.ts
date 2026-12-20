export type ApiTokenFromServer = {
  id: string;
  name: string;
  createdAt: string;
  status?: "active" | "revoked";
};
