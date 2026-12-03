import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { cookies } from "next/headers";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { normalizeEmail, verifyEmailSignInCode } from "@/lib/auth/email-code";
import { verifyWhatsAppSignInCode } from "@/lib/auth/whatsapp-code";
import {
  isExistingAccountOrAdmin,
  ONBOARDING_COOKIE_NAME,
} from "@/lib/auth/signup-gate";
import { originPolicyFromEnv, safeCallbackUrl } from "@/lib/security/origins";
import type { AppAuthProvider } from "@/types/next-auth";

async function upsertUserRecord(params: {
  email: string;
  name?: string | null;
  authProvider: AppAuthProvider;
}): Promise<{ id: string; email: string; name: string | null }> {
  const db = await getDb();
  const { users } = getCollections(db);
  const now = new Date();
  const emailNormalized = normalizeEmail(params.email);

  const result = await users.findOneAndUpdate(
    { emailNormalized },
    {
      $set: {
        email: emailNormalized,
        lastAuthProvider: params.authProvider,
        lastActiveAt: now,
        updatedAt: now,
        ...(params.name ? { name: params.name } : {}),
      },
      $setOnInsert: {
        emailNormalized,
        createdAt: now,
      },
    },
    { upsert: true, returnDocument: "after" },
  );

  if (!result || !result._id) {
    throw new Error("Failed to persist user record during sign-in.");
  }

  return {
    id: result._id.toHexString(),
    email: result.email,
    name: result.name ?? null,
  };
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: {
    strategy: "jwt",
    maxAge: 7 * 24 * 60 * 60, // 7 days
  },
  pages: {
    signIn: "/auth/signin",
    error: "/auth/error",
  },
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    }),
    Credentials({
      id: "email-code",
      name: "Email code",
      credentials: {
        email: { label: "Email", type: "email" },
        code: { label: "6-digit code", type: "text" },
      },
      async authorize(credentials) {
        const rawEmail =
          typeof credentials?.email === "string" ? credentials.email : "";
        const rawCode =
          typeof credentials?.code === "string" ? credentials.code : "";

        const verification = await verifyEmailSignInCode(rawEmail, rawCode);
        if (!verification.ok) {
          return null;
        }

        const user = await upsertUserRecord({
          email: verification.email,
          authProvider: "email-code",
        });

        return {
          id: user.id,
          email: user.email,
          name: user.name,
        };
      },
    }),
    Credentials({
      id: "whatsapp-code",
      name: "WhatsApp recovery code",
      credentials: {
        identifier: { label: "WhatsApp number or username", type: "text" },
        code: { label: "6-digit code", type: "text" },
      },
      async authorize(credentials) {
        const rawIdentifier =
          typeof credentials?.identifier === "string" ? credentials.identifier : "";
        const rawCode =
          typeof credentials?.code === "string" ? credentials.code : "";

        const verification = await verifyWhatsAppSignInCode(rawIdentifier, rawCode);
        if (!verification.ok) {
          return null;
        }

        return verification.user;
      },
    }),
  ],
  callbacks: {
    // Allow returning to the store and control apps (*.gumdrup.com) after sign-in.
    redirect({ url, baseUrl }) {
      if (url.startsWith(`${baseUrl}/`) || url === baseUrl) return url;
      const target = safeCallbackUrl(url, originPolicyFromEnv(), "");
      if (!target) return baseUrl;
      return target.startsWith("/") ? `${baseUrl}${target}` : target;
    },

    async signIn({ account, profile, user }) {
      if (account?.provider === "google") {
        const emailVerified = Boolean(
          profile && "email_verified" in profile && profile.email_verified,
        );
        const email =
          typeof profile?.email === "string"
            ? profile.email
            : typeof user.email === "string"
              ? user.email
              : "";

        if (!emailVerified || !email) {
          return false;
        }

        const isExisting = await isExistingAccountOrAdmin(email);
        if (!isExisting) {
          const cookieStore = await cookies();
          const hasOnboardingIntent =
            cookieStore.get(ONBOARDING_COOKIE_NAME)?.value === "1";
          if (!hasOnboardingIntent) {
            return "/my-list?reason=create-list-first";
          }
        }

        const persisted = await upsertUserRecord({
          email,
          name: typeof profile?.name === "string" ? profile.name : user.name,
          authProvider: "google",
        });
        user.id = persisted.id;
        user.email = persisted.email;
        user.name = persisted.name;
        return true;
      }

      if (account?.provider === "email-code" || account?.provider === "whatsapp-code") {
        return Boolean(user.id && user.email);
      }

      return false;
    },

    async jwt({ token, user, account }) {
      if (account && user) {
        token.userId = user.id;
        token.email = user.email ?? token.email;
        token.name = user.name ?? token.name ?? null;
        token.authProvider =
          account.provider === "google"
            ? "google"
            : account.provider === "whatsapp-code"
              ? "whatsapp-code"
              : "email-code";
      }
      return token;
    },

    async session({ session, token }) {
      if (token.userId && token.email && token.authProvider) {
        session.user = {
          ...session.user,
          id: token.userId,
          email: token.email,
          name: token.name ?? null,
          emailVerified: session.user?.emailVerified ?? null,
          authProvider: token.authProvider,
        };
      }
      return session;
    },
  },
});
