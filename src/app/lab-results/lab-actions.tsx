"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { LabResultDto } from "@/lib/experiment/contracts";
import {
  describeLabRequest,
  formatLabDate,
  sampleOf,
  type LabSaveRequest,
  type SampleLabels,
} from "@/lib/experiment/lab";
import { ConfirmDialog } from "./confirm-dialog";
import { LabForm } from "./lab-form";
import { sendLabRequest } from "./send";
import { primaryButton, secondaryButton } from "./styles";

const HEADING_ID = "lab-list-heading";
const NEW_BUTTON_ID = "lab-new-result";
const editButtonId = (id: string) => `lab-edit-${id}`;

type Notice = { text: string; failed: boolean };
type Workspace = {
  formOpen: boolean;
  editingId: string | null;
  savedId: string | null;
  labels: SampleLabels;
  edit: (result: LabResultDto) => void;
  report: (notice: Notice) => void;
};

const WorkspaceContext = createContext<Workspace | null>(null);

/**
 * Holds the one open form above the list. Its draft therefore survives a
 * refresh that moves or removes the edited record, or that ends the session.
 */
export function LabWorkspace({
  csrfToken,
  labels,
  children,
}: {
  csrfToken: string | null;
  labels: SampleLabels;
  children: ReactNode;
}) {
  const [form, setForm] = useState<{ key: number; result: LabResultDto | null } | null>(null);
  // A create whose answer was lost. It outlives the form, so closing and
  // reopening cannot turn the same result into a second record.
  const [unresolved, setUnresolved] = useState<LabSaveRequest | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const returnFocusTo = useRef<string | null>(null);

  useEffect(() => {
    if (form || !returnFocusTo.current) return;
    const opener = document.getElementById(returnFocusTo.current);
    returnFocusTo.current = null;
    (opener ?? document.getElementById(HEADING_ID))?.focus();
  }, [form]);

  const open = (result: LabResultDto | null) => {
    setSavedId(null);
    setNotice(null);
    setForm((current) => ({ key: (current?.key ?? 0) + 1, result }));
  };

  const close = (saved: string | null) => {
    returnFocusTo.current = form?.result ? editButtonId(form.result.id) : NEW_BUTTON_ID;
    setSavedId(saved);
    setNotice(saved ? { text: "Kaydedildi.", failed: false } : null);
    setForm(null);
  };

  const workspace: Workspace = {
    formOpen: form !== null,
    editingId: form?.result?.id ?? null,
    savedId,
    labels,
    edit: open,
    report: (next) => {
      setSavedId(null);
      setNotice(next);
      document.getElementById(HEADING_ID)?.focus();
    },
  };

  return (
    <WorkspaceContext value={workspace}>
      {form ? (
        <div className="mb-6">
          <LabForm
            key={form.key}
            result={form.result}
            csrfToken={csrfToken ?? ""}
            labels={labels}
            unresolved={form.result ? null : unresolved}
            onUnresolved={setUnresolved}
            onReload={open}
            onClose={close}
          />
        </div>
      ) : csrfToken ? (
        <div className="mb-6">
          {unresolved ? (
            <p className="mb-2 text-sm text-[#854d0e] [overflow-wrap:anywhere]">
              Önceki kayıt ulaşmış olabilir: {describeLabRequest(unresolved)}
            </p>
          ) : null}
          <button
            id={NEW_BUTTON_ID}
            type="button"
            onClick={() => open(null)}
            className={primaryButton}
          >
            {unresolved ? "Önceki kaydı kontrol et" : "Yeni sonuç ekle"}
          </button>
        </div>
      ) : null}
      <h2 id={HEADING_ID} tabIndex={-1} className="mb-3 text-sm font-semibold text-ink">
        Sonuçlar
      </h2>
      <div role="status">
        {notice ? (
          <p className={`mb-3 text-sm ${notice.failed ? "text-[#b91c1c]" : "text-[#15803d]"}`}>
            {notice.text}
          </p>
        ) : null}
      </div>
      {children}
    </WorkspaceContext>
  );
}

/** Edit and delete controls of one listed result. */
export function LabResultActions({
  result,
  csrfToken,
}: {
  result: LabResultDto;
  csrfToken: string;
}) {
  const router = useRouter();
  const workspace = useContext(WorkspaceContext);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!workspace) return null;
  const { editingId, formOpen, labels, savedId, edit, report } = workspace;
  const editing = editingId === result.id;
  const name = `${labels[sampleOf(result.potId)]}, ${result.laboratoryName}, ${formatLabDate(result.analysisDate)}`;

  const remove = async () => {
    if (busy.current) return;
    busy.current = true;
    setDeleting(true);
    setError(null);

    const response = await sendLabRequest(`/api/lab-results/${result.id}`, csrfToken, {
      method: "DELETE",
      body: JSON.stringify({ expectedVersion: result.version }),
    });

    busy.current = false;
    setDeleting(false);
    if (response.ok || response.status === 404 || response.status === 409) {
      // Closed on a conflict too, so a second click cannot delete a newer
      // version that nobody has looked at.
      setConfirming(false);
      setDeleted(response.ok);
      router.refresh();
      // After the dialog has closed and handed focus back.
      setTimeout(() =>
        report(
          response.ok
            ? { text: "Kayıt silindi.", failed: false }
            : { text: response.message, failed: true },
        ),
      );
      return;
    }
    setError(response.message);
    if (response.code === "forbidden") router.refresh();
  };

  if (deleted) return <p className="mt-2 text-sm text-muted">Bu kayıt silindi.</p>;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button
        id={editButtonId(result.id)}
        type="button"
        onClick={() => edit(result)}
        disabled={formOpen}
        aria-label={`Düzenle: ${name}`}
        className={secondaryButton}
      >
        {editing ? "Düzenleniyor" : "Düzenle"}
      </button>
      <button
        ref={deleteRef}
        type="button"
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
        disabled={editing}
        aria-label={`Sil: ${name}`}
        className={secondaryButton}
      >
        Sil
      </button>
      {savedId === result.id ? <span className="text-sm text-[#15803d]">Kaydedildi.</span> : null}
      {confirming ? (
        <ConfirmDialog
          title="Sonuç silinsin mi?"
          description={`${name} kaydı, parametreleri ve varsa PDF raporu kalıcı olarak silinir.`}
          confirmLabel={deleting ? "Siliniyor…" : "Kalıcı olarak sil"}
          pending={deleting}
          error={error}
          openerRef={deleteRef}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void remove()}
        />
      ) : null}
    </div>
  );
}
