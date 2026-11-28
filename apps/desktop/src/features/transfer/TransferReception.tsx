// The whole reception of a transfer: scanning and import (TransferReceive), then the result with its
// sign-ins, then the signatures. This file only says which step follows which and when it is over.

import { useRef, useState } from "react";
import { ReceivedResult, type SignatureStep } from "./ReceivedResult";
import { SignatureChoice } from "./SignatureChoice";
import { TransferReceive, type ImportDone } from "./TransferReceive";

interface Props {
  /**
   * The person ended the reception after an import, by "Done" on the result or by leaving the
   * signatures: close the window, and a first start is over. Called once. Never called when the
   * window is taken down on the way or the transfer is cancelled or started over. It doesn't say
   * that a mailbox was added.
   */
  onFinished: () => void;
}

/** What follows the import. Its window already pads it. */
function AfterImport({ done, onFinished }: Props & { done: ImportDone }) {
  /** Set once the person went on to the signatures: no sign-in is offered after that. */
  const [step, setStep] = useState<SignatureStep | null>(null);
  const finished = useRef(false);
  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    onFinished();
  };
  if (step) return <SignatureChoice done={done} step={step} onClose={finish} />;
  return <ReceivedResult done={done} onClose={finish} onSignatures={setStep} />;
}

/**
 * The content of the reception window. Mount it only while that window is open, and keep it mounted
 * under the app lock (see TransferReceive).
 */
export function TransferReception({ onFinished }: Props) {
  return <TransferReceive renderResult={(done) => <AfterImport done={done} onFinished={onFinished} />} />;
}
