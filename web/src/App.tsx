import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect } from "react";
import { useMeQuery } from "@/api/auth";
import { AppShell } from "@/components/AppShell";
import { AuthScreen } from "@/components/AuthScreen";
import { useAppStore } from "@/stores/appStore";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

function AuthGate() {
  const theme = useAppStore((state) => state.theme);
  const meQuery = useMeQuery();

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  if (meQuery.isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--tv-bg)] text-[var(--tv-text-muted)]">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--tv-primary)]" />
        <p className="text-xs">正在加载你的空间...</p>
      </div>
    );
  }

  if (meQuery.isError || !meQuery.data) {
    return <AuthScreen />;
  }

  return <AppShell user={meQuery.data} />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthGate />
    </QueryClientProvider>
  );
}

export default App;
