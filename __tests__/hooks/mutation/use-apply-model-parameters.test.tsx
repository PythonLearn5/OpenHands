import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useApplyModelParameters } from "#/hooks/mutation/use-apply-model-parameters";
import { useOptimisticUserMessageStore } from "#/stores/optimistic-user-message-store";
import { useWorkspaceMutationCounter } from "#/stores/use-workspace-mutation-counter";

// Mocks must be declared before the SUT is imported.
const uploadTextFile = vi.fn();
vi.mock("@openhands/typescript-client/clients", () => ({
  // A plain function so `new FileClient(...)` stays constructible.
  FileClient: function FileClient() {
    return { uploadTextFile };
  },
}));

const resolvePathMock = vi.fn();
vi.mock("#/api/workspace-upload-path", () => ({
  resolveAbsoluteWorkspacePath: (workingDir: string) =>
    resolvePathMock(workingDir),
}));

const useActiveConversationMock = vi.fn();
vi.mock("#/hooks/query/use-active-conversation", () => ({
  useActiveConversation: () => useActiveConversationMock(),
}));

vi.mock("#/hooks/use-conversation-id", () => ({
  useOptionalConversationId: () => ({ conversationId: "conv-params" }),
}));

const sendMock = vi.fn();
vi.mock("#/hooks/use-send-message", () => ({
  useSendMessage: () => ({ send: sendMock }),
}));

const RELATIVE_PATH = "model/A01_参数.json";
const EDITED_JSON = '{"parameters":[{"name":"height","value":12}]}';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useApplyModelParameters", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useOptimisticUserMessageStore.getState().clearPendingMessages();
    useActiveConversationMock.mockReturnValue({
      data: {
        workspace: { working_dir: "/workspace/project/" },
        conversation_url: null,
        session_api_key: null,
      },
    });
    resolvePathMock.mockResolvedValue("/workspace/project");
    sendMock.mockResolvedValue(undefined);
  });

  it("writes the edited document into the workspace and asks the agent to rebuild it", async () => {
    // Arrange
    uploadTextFile.mockResolvedValue({ success: true });
    const before = useWorkspaceMutationCounter.getState().count;
    const { result } = renderHook(() => useApplyModelParameters(), { wrapper });

    // Act
    await result.current.mutateAsync({
      relativePath: RELATIVE_PATH,
      json: EDITED_JSON,
    });

    // Assert
    expect(uploadTextFile).toHaveBeenCalledWith(
      EDITED_JSON,
      `/workspace/project/${RELATIVE_PATH}`,
      "A01_参数.json",
    );
    expect(useWorkspaceMutationCounter.getState().count).toBe(before + 1);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0]).toMatchObject({
      args: { content: expect.stringContaining(RELATIVE_PATH) },
    });
    expect(
      useOptimisticUserMessageStore
        .getState()
        .pendingMessages.map((message) => ({
          conversationId: message.conversationId,
          text: message.text,
          status: message.status,
        })),
    ).toEqual([
      {
        conversationId: "conv-params",
        text: expect.stringContaining(RELATIVE_PATH),
        status: "sending",
      },
    ]);
  });

  it("keeps the agent out of the loop when the write itself fails", async () => {
    // Arrange
    uploadTextFile.mockResolvedValue({ success: false });
    const { result } = renderHook(() => useApplyModelParameters(), { wrapper });

    // Act
    const attempt = result.current.mutateAsync({
      relativePath: RELATIVE_PATH,
      json: EDITED_JSON,
    });

    // Assert
    await expect(attempt).rejects.toThrow();
    expect(uploadTextFile).toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
    expect(useOptimisticUserMessageStore.getState().pendingMessages).toEqual(
      [],
    );
  });
});
