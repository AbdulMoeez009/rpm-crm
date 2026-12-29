import ModulePage from "@/components/module-page";

export function generateStaticParams() {
  return [
    "pipeline", "follow-ups", "company-brain", "radar", "reports", "external-research",
    "actions", "tasks", "revenue", "settings", "team", "dashboard",
  ].map((module) => ({ module }));
}

export default function WorkspaceModuleRoute() {
  return <ModulePage />;
}
