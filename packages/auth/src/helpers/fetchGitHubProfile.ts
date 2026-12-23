import { ky } from "@typebot.io/lib/ky";
import type { GitHubEmail, GitHubProfile } from "next-auth/providers/github";

/**
 * Replaces the Auth.js request, which drops whether GitHub verified the email.
 * An address missing from the user's email list counts as unverified, also when
 * the list can't be read: users already linked to GitHub still sign in.
 */
export const fetchGitHubProfile = async (accessToken: string | undefined) => {
  const github = ky.extend({
    prefixUrl: "https://api.github.com",
    retry: 0,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": "typebot",
    },
  });
  const profile = await github.get("user").json<GitHubProfile>();
  const emails = await github
    .get("user/emails", { searchParams: { per_page: 100 } })
    .json<GitHubEmail[]>()
    .catch(() => []);
  const email =
    profile.email ||
    (emails.find(({ primary }) => primary) ?? emails[0])?.email;

  return {
    ...profile,
    email,
    email_verified: emails.some(
      (candidate) => candidate.email === email && candidate.verified,
    ),
  };
};
