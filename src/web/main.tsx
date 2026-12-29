import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Component, type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { ErrorDetail } from "./ErrorDetail.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("No #root");

class ErrorBoundary extends Component<{ children: ReactNode }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        className="grid min-h-dvh place-content-center gap-3 px-6 text-center text-lg"
      >
        <p>Something broke while drawing this page. Reload to try again.</p>
        <ErrorDetail error={this.state.error} />
      </div>
    );
  }
}

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </QueryClientProvider>
  </StrictMode>,
);
