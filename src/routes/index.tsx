import { createFileRoute } from "@tanstack/react-router";
import { TodayScreen } from "@/components/today";

export const Route = createFileRoute("/")({ ssr: false, component: Home });

function Home() {
  return <TodayScreen />;
}