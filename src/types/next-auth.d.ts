import "next-auth";
import "next-auth/jwt";

export type AppAuthProvider = "google" | "email-code" | "whatsapp-code";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name?: string | null;
      authProvider: AppAuthProvider;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    userId?: string;
    email?: string;
    name?: string | null;
    authProvider?: AppAuthProvider;
  }
}
