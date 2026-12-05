import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/reports")({
  ssr: false,
  component: Layout,
});

function Layout() {
  return <Outlet />;
}