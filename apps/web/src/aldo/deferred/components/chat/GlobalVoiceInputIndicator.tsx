import { useAudioChoice } from "../../../../speech/voiceConsent";
import { deferred } from "../../../deferred";

const Indicator = deferred(() =>
  import("../../../../components/chat/GlobalVoiceInputIndicator").then(
    (module) => module.GlobalVoiceInputIndicator,
  ),
);

/** A retained dictation needs its host only after a microphone destination was chosen. */
export function GlobalVoiceInputIndicator({ hidden = false }: { hidden?: boolean }) {
  const choice = useAudioChoice();
  return choice && choice !== "off" ? <Indicator hidden={hidden} /> : null;
}
