import "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string; // google_id
      name?: string | null;
      email?: string | null;
      image?: string | null;
    };
  }
}
