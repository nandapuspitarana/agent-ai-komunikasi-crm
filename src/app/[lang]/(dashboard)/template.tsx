// A template (unlike the layout) gets a fresh instance on every navigation, so each
// dashboard page eases in instead of snapping into place. The sidebar and header live in
// the layout and do not move.
export default function DashboardTemplate({ children }: { children: React.ReactNode }) {
  return <div className="h-full animate-page-in">{children}</div>;
}
