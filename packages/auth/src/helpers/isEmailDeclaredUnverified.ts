import { env } from "@typebot.io/env";
import { getAtPath, isDefined } from "@typebot.io/lib/utils";
import type { Account, Profile } from "next-auth";

/**
 * A provider that says nothing about verification is trusted: the self-hosting
 * docs ask administrators to only connect one that controls its addresses.
 */
export const isEmailDeclaredUnverified = (
  account: Account,
  profile: Profile | undefined,
) => {
  if (!profile) return false;
  switch (account.provider) {
    case "gitlab":
      return profile.confirmed_at === null;
    case "microsoft-entra-id":
      return [profile.xms_edov, profile.email_verified].some(isDeclaredFalse);
    case "custom-oauth":
      return [
        getAtPath(profile, getCustomOAuthEmailVerifiedPath()),
        profile.email_verified,
      ].some(isDeclaredFalse);
    default:
      return isDeclaredFalse(profile.email_verified);
  }
};

// Some providers send strings or numbers instead of booleans, such as Cognito.
const isDeclaredFalse = (claim: unknown) =>
  isDefined(claim) && !["true", "1"].includes(String(claim).toLowerCase());

const getCustomOAuthEmailVerifiedPath = () =>
  [
    ...env.CUSTOM_OAUTH_USER_EMAIL_PATH.split(".").slice(0, -1),
    "email_verified",
  ].join(".");
