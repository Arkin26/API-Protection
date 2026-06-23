import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import { Layout } from "./Layout";
import { GuardrailsPage } from "./pages/GuardrailsPage";
import { ChatPage } from "./pages/ChatPage";
import { LogDetailPage, LogsPage } from "./pages/LogsPage";
import { McpStatusPage } from "./pages/McpStatusPage";
import "./index.css";

const queryClient = new QueryClient();

function LogDetailRoute() {
  const { id } = useParams();
  if (!id) return <Navigate to="/logs" replace />;
  return <LogDetailPage conversationId={id} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<GuardrailsPage />} />
            <Route path="chat" element={<ChatPage />} />
            <Route path="logs" element={<LogsPage />} />
            <Route path="logs/:id" element={<LogDetailRoute />} />
            <Route path="mcp" element={<McpStatusPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>
);
