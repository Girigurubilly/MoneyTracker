import { createFileRoute } from "@tanstack/react-router";
import { AssetsScreen } from "@/components/assets";

export const Route = createFileRoute("/assets")({ ssr: false, component: Page });

function Page() {
  return <AssetsScreen />;
}