export const GATEWAY_CHANNEL_COMMAND_SPECS = [
  {
    name: "help",
    slash: "/help",
    description: "Show available commands and usage info.",
  },
  {
    name: "new",
    slash: "/new",
    description: "Start a new Cohub session for this conversation.",
  },
  {
    name: "status",
    slash: "/status",
    description: "Show the current Cohub session status.",
  },
  {
    name: "model",
    slash: "/model",
    description: "Show or change the model for this conversation.",
  },
  {
    name: "models",
    slash: "/models",
    description: "List all available models.",
  },
] as const;

export type GatewayChannelCommandName = typeof GATEWAY_CHANNEL_COMMAND_SPECS[number]["name"];
export const GATEWAY_CHANNEL_COMMAND_NAMES = GATEWAY_CHANNEL_COMMAND_SPECS.map((spec) => spec.name) as [
  GatewayChannelCommandName,
  ...GatewayChannelCommandName[],
];

export interface GatewayChannelCommand {
  name: GatewayChannelCommandName;
  rawText?: string;
  args?: string;
}
