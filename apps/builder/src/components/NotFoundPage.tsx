import { buttonVariants } from "@typebot.io/ui/components/Button";
import { ArrowLeft01Icon } from "@typebot.io/ui/icons/ArrowLeft01Icon";
import Link from "next/link";

type Props = {
  resourceName: string;
  reloadDashboard?: boolean;
};
export const NotFoundPage = ({ resourceName, reloadDashboard }: Props) => {
  const DashboardLink = reloadDashboard ? "a" : Link;
  return (
    <div className="flex justify-center items-center w-full h-screen">
      <div className="flex flex-col items-center gap-6">
        <div className="flex flex-col items-center gap-2">
          <h2>404</h2>
          <p className="text-xl">{resourceName} not found.</p>
        </div>
        <DashboardLink className={buttonVariants()} href="/typebots">
          <ArrowLeft01Icon />
          Dashboard
        </DashboardLink>
      </div>
    </div>
  );
};
