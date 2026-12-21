import { ORPCError } from "@orpc/server";
import { RejectedRequestORPCError } from "@typebot.io/config/orpc/RejectedRequestORPCError";
import { ky } from "@typebot.io/lib/ky";
import { HTTPError } from "ky";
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
  const response = await ky
    .get(`${dialog360BaseUrl}/health_status`, {
      searchParams: phoneNumberId
        ? undefined
        : { fields: "display_phone_number" },
      headers: { [dialog360AuthHeaderName]: apiKey },
      redirect: "error",
      retry: 0,
    })
    .json()
    .catch((error: unknown) => {
      const status =
        error instanceof HTTPError ? error.response.status : undefined;
      if (status === 401)
        throw new RejectedRequestORPCError("BAD_REQUEST", {
          message:
            "360dialog rejected the API key. Check that it is active and belongs to this number.",
        });
      if (status === 403)
        throw new RejectedRequestORPCError("BAD_REQUEST", {
          message:
            "360dialog blocked access to phone number verification. Contact 360dialog support.",
        });
      throw createVerificationUnavailableError();
    });
  const health = healthSchema.safeParse(response);
  if (!health.success) throw createVerificationUnavailableError();
  const phones = health.data.health_status.entities.filter(
    (entity) => entity.entity_type === "PHONE_NUMBER",
  );
  const phone = phones[0];
  if (!phone || phones.length !== 1) throw createVerificationUnavailableError();
  if (phoneNumberId && phoneNumberId !== phone.id)
    throw createPhoneNumberMismatchError();
  if (phone.can_send_message === "BLOCKED")
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Messaging is blocked for this number. Check its status in 360dialog Hub.",
    });
  if (
    phone.can_send_message !== "AVAILABLE" &&
    phone.can_send_message !== "LIMITED"
  )
    throw createVerificationUnavailableError();
  if (phoneNumberId) return phone.id;

  const displayNumber = health.data.display_phone_number;
  if (!displayNumber) throw createVerificationUnavailableError();
  if (!isSamePhoneNumber(name, displayNumber))
    throw createPhoneNumberMismatchError();
  return phone.id;
};

const createPhoneNumberMismatchError = () =>
  new ORPCError("BAD_REQUEST", {
    message: "Use a 360dialog API key for the original phone number.",
  });

const createVerificationUnavailableError = () =>
  new ORPCError("BAD_GATEWAY", {
    message:
      "We couldn't verify the phone number with 360dialog. Try again later.",
  });

const healthSchema = z.object({
  display_phone_number: z.string().optional(),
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
