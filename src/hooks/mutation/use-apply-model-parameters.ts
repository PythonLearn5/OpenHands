import { useMutation } from "@tanstack/react-query";
import { FileClient } from "@openhands/typescript-client/clients";

import { getAgentServerClientOptions } from "#/api/agent-server-client-options";
import { resolveAbsoluteWorkspacePath } from "#/api/workspace-upload-path";
import { useActiveConversation } from "#/hooks/query/use-active-conversation";
import { useOptionalConversationId } from "#/hooks/use-conversation-id";
import { useSendMessage } from "#/hooks/use-send-message";
import { createChatMessage } from "#/services/chat-service";
import { useOptimisticUserMessageStore } from "#/stores/optimistic-user-message-store";
import { useWorkspaceMutationCounter } from "#/stores/use-workspace-mutation-counter";

export interface ApplyModelParametersVariables {
  /** Path relative to the conversation working dir, e.g. `model/A01_参数.json`. */
  relativePath: string;
  /** Serialized parameter document produced by `serializeParametersJson`. */
  json: string;
}

/**
 * Rebuild prompt sent to the agent after the parameter file is written back.
 * Agent-facing instruction text, not UI chrome, so it stays a stable constant
 * rather than an i18n key; it is Chinese to match the `<图号>_参数.json`
 * ledger workflow.
 */
const buildRebuildPrompt = (relativePath: string): string =>
  `建模参数文件 ${relativePath} 已通过「建模参数」面板更新。` +
  `请重新读取 ${relativePath}，按其中的参数值重跑 build123d 建模脚本，` +
  `并重新生成输出的模型文件。`;

/**
 * Writes an edited `<图号>_参数.json` back into the active conversation's
 * workspace and asks the agent to rebuild the model with the new values.
 *
 * The write goes through the typed `FileClient` so local and cloud runtimes
 * share one path; the workspace mutation counter is bumped so every
 * `workspace-file-content` observer (the parameter file itself and the model
 * preview URL) refetches once the agent regenerates.
 */
export function useApplyModelParameters() {
  const { data: conversation } = useActiveConversation();
  const { conversationId } = useOptionalConversationId();
  const { send } = useSendMessage();
  const bumpWorkspaceMutationCounter = useWorkspaceMutationCounter(
    (state) => state.bump,
  );

  return useMutation({
    mutationKey: ["apply-model-parameters", conversationId],
    mutationFn: async ({
      relativePath,
      json,
    }: ApplyModelParametersVariables): Promise<string> => {
      if (!conversationId) throw new Error("No active conversation");

      const workingDir =
        conversation?.workspace?.working_dir?.trim() ?? undefined;
      const overrides = {
        conversationId,
        conversationUrl: conversation?.conversation_url ?? null,
        sessionApiKey: conversation?.session_api_key ?? null,
      };
      // Anchor the workspace-relative path against the agent-server's own home
      // so a relative default working dir still resolves inside the sandbox.
      const absoluteDir = await resolveAbsoluteWorkspacePath(
        workingDir ?? "",
        overrides,
      );
      const destination = `${absoluteDir.replace(/[/\\]+$/, "")}/${relativePath.replace(/^[/\\]+/, "")}`;

      const result = await new FileClient(
        getAgentServerClientOptions({
          ...overrides,
          workingDir: absoluteDir,
        }),
      ).uploadTextFile(
        json,
        destination,
        relativePath.split(/[/\\]/).pop() ?? relativePath,
      );
      if (result?.success === false) {
        throw new Error(`Failed to write ${relativePath}`);
      }

      // The file on disk is current now; make the cached read and the model
      // preview URL skip their stale copies.
      bumpWorkspaceMutationCounter();

      const prompt = buildRebuildPrompt(relativePath);
      const timestamp = new Date().toISOString();
      const pendingId = useOptimisticUserMessageStore
        .getState()
        .enqueuePendingMessage({ conversationId, text: prompt, timestamp });
      try {
        await send(createChatMessage(prompt, [], [], timestamp));
      } catch (error) {
        useOptimisticUserMessageStore
          .getState()
          .markPendingMessageError(
            pendingId,
            error instanceof Error ? error.message : "Failed to send message",
          );
      }

      return destination;
    },
    meta: { disableToast: true },
  });
}
