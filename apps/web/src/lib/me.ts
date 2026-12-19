/**
 * Assumed `GET /me` shape until A publishes the response type.
 * Fields match the identity account record a person may see.
 */
export type MeView = {
  id: string;
  email: string;
  displayName: string;
  memoryEnabled: boolean;
};
