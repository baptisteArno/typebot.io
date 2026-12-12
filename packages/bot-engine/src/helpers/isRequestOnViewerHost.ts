export type RequestHost = {
  host?: string;
  forwardedHost?: string;
};

export const isRequestOnViewerHost = ({
  host,
  forwardedHost,
  viewerUrls,
}: RequestHost & { viewerUrls: string[] }) =>
  viewerUrls.some((url) => {
    const viewerHostname = url.split("//")[1]?.split(":")[0];
    if (!viewerHostname) return false;
    return (
      host?.split(":")[0].includes(viewerHostname) ||
      forwardedHost?.split(":")[0].includes(viewerHostname)
    );
  });
