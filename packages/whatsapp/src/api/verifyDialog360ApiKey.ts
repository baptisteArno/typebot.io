import { ORPCError } from "@orpc/server";
import { ky } from "@typebot.io/lib/ky";
import { z } from "zod";
import { dialog360AuthHeaderName, dialog360BaseUrl } from "../constants";
import { isSamePhoneNumber } from "../isSamePhoneNumber";

export const verifyDialog360ApiKey = async ({
  apiKey,
  name,
  phoneNumberId,
}: {
  apiKey: string;
  name: string;
  phoneNumberId?: string;
}) => {
  const get = (path: string) =>
    ky
      .get(dialog360BaseUrl + path, {
        headers: { [dialog360AuthHeaderName]: apiKey },
        redirect: "error",
        retry: 0,
      })
      .json()
      .catch(() => undefined);
  const health = healthSchema.safeParse(await get("/health_status"));
  const phones = health.success
    ? health.data.health_status.entities.filter(
        (entity) => entity.entity_type === "PHONE_NUMBER",
      )
    : [];
  const phone = phones[0];
  if (
    !phone ||
    phones.length !== 1 ||
    phone.can_send_message !== "AVAILABLE" ||
    (phoneNumberId && phoneNumberId !== phone.id)
  )
    throw new ORPCError("BAD_REQUEST", {
      message: "Use an active 360dialog API key for the original phone number.",
    });
  if (phoneNumberId) return phone.id;

  // Older connections only stored a display number. WABA membership alone
  // cannot identify the channel behind a key when several numbers share it.
  const waba = z
    .object({ numbers_on_this_waba: z.array(z.string()) })
    .safeParse(await get("/waba_webhook"));
  if (
    !waba.success ||
    waba.data.numbers_on_this_waba.length !== 1 ||
    !isSamePhoneNumber(name, waba.data.numbers_on_this_waba[0])
  )
    throw new ORPCError("BAD_REQUEST", {
      message:
        "360dialog could not confirm a single matching number for this account. Your connection hasn't changed.",
    });
  return phone.id;
};

const healthSchema = z.object({
  health_status: z.object({
    entities: z.array(
      z.object({
        id: z.string().min(1),
        entity_type: z.string(),
        can_send_message: z.string().optional(),
      }),
    ),
  }),
});
