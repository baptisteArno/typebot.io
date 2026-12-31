import { PrismaService } from "@typebot.io/prisma/effect";
import type { TypebotId, UserId } from "@typebot.io/shared-core/domain";
import { Effect, Layer } from "effect";
import { TypebotRepo } from "../application/TypebotRepo";
import { isReadableBy } from "../helpers/isReadableBy";
import { isWritableBy } from "../helpers/isWritableBy";

export const PrismaTypebotRepository = Layer.effect(
  TypebotRepo,
  Effect.gen(function* () {
    const prisma = yield* PrismaService;

    const canReadTypebot = Effect.fn("PrismaTypebotRepository.canReadTypebot")(
      function* (typebotId: TypebotId, userId: UserId) {
        const typebot = yield* prisma.typebot
          .findFirst({
            where: {
              id: typebotId,
              ...isReadableBy(userId),
            },
            select: { id: true },
          })
          .pipe(Effect.orDie);

        return typebot !== null;
      },
    );

    const canWriteTypebot = Effect.fn(
      "PrismaTypebotRepository.canWriteTypebot",
    )(function* (typebotId: TypebotId, userId: UserId) {
      const typebot = yield* prisma.typebot
        .findFirst({
          where: {
            id: typebotId,
            ...isWritableBy(userId),
          },
          select: { id: true },
        })
        .pipe(Effect.orDie);

      return typebot !== null;
    });

    return TypebotRepo.of({
      canReadTypebot,
      canWriteTypebot,
    });
  }),
);
