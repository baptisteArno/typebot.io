import { createActionHandler } from "@typebot.io/forge";
import QRCode from "qrcode";
import { generateQrCode } from "./actions/generateQrCodeImage";

export default [
  createActionHandler(generateQrCode, {
    server: async ({ options, variables, logs, uploadTemporaryFile }) => {
      if (!options.data)
        return logs.add(
          "QR code data is empty. Please provide the data to be encoded into the QR code.",
        );
      if (!options.saveUrlInVariableId)
        return logs.add(
          "QR code image URL is not specified. Please select a variable to save the generated QR code image.",
        );

      if (!uploadTemporaryFile) return logs.add("Storage is unavailable");
      const url = await uploadTemporaryFile(
        await QRCode.toBuffer(options.data),
        "image/png",
      );

      variables.set([{ id: options.saveUrlInVariableId, value: url }]);
    },
  }),
];
