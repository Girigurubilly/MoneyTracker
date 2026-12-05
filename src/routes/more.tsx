import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/more")({
  ssr: false,
  component: Layout,
});

function Layout() {
  return <Outlet />;
}