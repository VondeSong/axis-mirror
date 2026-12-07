import { useState, type ComponentProps } from "react";
import CloudAgents from "./CloudAgents";
import type { MobileAgentNavigation } from "./MobileNavigation";

type Props = Omit<ComponentProps<typeof CloudAgents>, "mobileDock"> & { mobileNavigation?: MobileAgentNavigation; composeOnEntry?: boolean };

export default function MobilePersonalAgents({ mobileNavigation, composeOnEntry = false, ...props }: Props) {
  const [saved, setSaved] = useState<{ revision: number; incomingDraft: string; returnFocus?: "sessions" | "model" }>({ revision: 0, incomingDraft: "" });
  const [expanded, setExpanded] = useState(composeOnEntry);
  return <CloudAgents {...props} key={saved.revision} incomingDraft={saved.incomingDraft} settingsReturnFocus={saved.returnFocus}
    mobileDock={mobileNavigation && { ...mobileNavigation, expanded, setExpanded }}
    onPersonalSaved={(incomingDraft, returnFocus) => setSaved(value => ({ revision: value.revision + 1, incomingDraft: incomingDraft ?? "", returnFocus }))} />;
}
