import { createBlock } from "@typebot.io/forge";
import { findWorkEmail } from "./actions/findWorkEmail";
import { listFormDRaises } from "./actions/listFormDRaises";
import { listLayoffNotices } from "./actions/listLayoffNotices";
import { auth } from "./auth";
import { FoxApisLogo } from "./logo";

export const foxapisBlock = createBlock({
  id: "foxapis",
  name: "FoxAPIs",
  tags: ["data", "enrichment"],
  LightLogo: FoxApisLogo,
  auth,
  actions: [findWorkEmail, listFormDRaises, listLayoffNotices],
  docsUrl: "https://foxapis.com/docs",
});
