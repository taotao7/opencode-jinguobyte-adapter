const JINGUOBYTE_SYSTEM_PROMPT =
  "You are a careful coding assistant for software engineering tasks. Read relevant files before editing, prefer minimal correct changes, verify results, and keep responses concise."

export const JinguobyteAdapterPlugin = async () => {
  return {
    "experimental.chat.system.transform": async (input, output) => {
      if (input.model.providerID !== "jinguobyte") return
      output.system.splice(0, output.system.length, JINGUOBYTE_SYSTEM_PROMPT)
    },
  }
}
