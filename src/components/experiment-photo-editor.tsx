"use client";

import { useRef, useState, type RefObject } from "react";
import { PHOTO_ACCEPT, preparePhoto, type PhotoResult } from "@/app/pots/[id]/photo";
import {
  Field,
  WriteDialog,
  sendWrite,
  type WriteResult,
} from "@/app/pots/[id]/write-dialog";
import { inputClass, secondaryButtonClass } from "@/components/form-classes";
import { cn } from "@/lib/cn";
import { assetUrl } from "@/lib/experiment/contracts";

const MAX_PHOTOS = 3;
const API_PATH = "/api/experiment-assets";

type Photo = { id: string; photoSlot: number | null };
type Owner = { kind: "electrode" | "journal"; id: string };
type Open = { action: "add" } | { action: "remove"; photo: Photo; version: number } | null;

/**
 * Photos of one electrode or journal entry, with add and remove buttons for
 * editors. Every change moves the record's version and refreshes the page.
 */
export function ExperimentPhotoEditor({
  owner,
  version,
  photos,
  label,
  csrfToken,
}: {
  owner: Owner;
  /** Current version of the owning record. */
  version: number;
  /** Ids and slots only, as read with `photoInclude`. */
  photos: Photo[];
  /** Names the record for screen readers, for example "Kanal 3, A elektrotu". */
  label: string;
  /** Null hides the buttons. */
  csrfToken: string | null;
}) {
  const [open, setOpen] = useState<Open>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  // Survives both a removed photo and a hidden add button.
  const groupRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(null);

  if (photos.length === 0 && !csrfToken) return null;

  return (
    <div
      ref={groupRef}
      role="group"
      tabIndex={-1}
      aria-label={`Fotoğraflar: ${label}`}
      className="space-y-3"
    >
      {photos.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo, index) => (
            <li key={photo.id} className="min-w-0 space-y-2">
              <a href={assetUrl(photo)} target="_blank" rel="noreferrer" className="block">
                {/* Served by our own no-store route, so the image optimizer adds nothing. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={assetUrl(photo)}
                  alt={`${label}, fotoğraf ${index + 1}`}
                  loading="lazy"
                  decoding="async"
                  className="aspect-square w-full rounded-lg border border-line bg-subtle object-cover"
                />
              </a>
              {csrfToken ? (
                <button
                  type="button"
                  aria-label={`Fotoğraf ${index + 1}: kaldır`}
                  onClick={() => setOpen({ action: "remove", photo, version })}
                  className={secondaryButtonClass}
                >
                  Kaldır
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {csrfToken && photos.length < MAX_PHOTOS ? (
        <button
          ref={addRef}
          type="button"
          onClick={() => setOpen({ action: "add" })}
          className={secondaryButtonClass}
        >
          Fotoğraf ekle
        </button>
      ) : null}

      {csrfToken && open?.action === "add" ? (
        <AddPhotoDialog
          owner={owner}
          version={version}
          csrfToken={csrfToken}
          openerRef={photos.length < MAX_PHOTOS - 1 ? addRef : groupRef}
          onClose={close}
        />
      ) : null}
      {csrfToken && open?.action === "remove" ? (
        <WriteDialog
          title="Fotoğraf kaldırılsın mı?"
          submitLabel="Kaldır"
          pendingLabel="Kaldırılıyor…"
          danger
          openerRef={groupRef}
          onClose={close}
          send={() =>
            sendWrite(`${API_PATH}/${open.photo.id}`, "DELETE", csrfToken, {
              owner,
              expectedVersion: open.version,
            })
          }
        >
          {() => <p className="text-sm text-ink">Fotoğraf kalıcı olarak silinir.</p>}
        </WriteDialog>
      ) : null}
    </div>
  );
}

type PhotoState =
  | { status: "none" | "preparing" | "ready" }
  | { status: "failed"; message: string };

function AddPhotoDialog({
  owner,
  version,
  csrfToken,
  openerRef,
  onClose,
}: {
  owner: Owner;
  version: number;
  csrfToken: string;
  openerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  // Fixed when the dialog opens, like the other edit dialogs.
  const [openedVersion] = useState(version);
  const [photo, setPhoto] = useState<PhotoState>({ status: "none" });
  // One operation id and one preparation per chosen file, so that a retry after
  // a lost answer sends the same bytes and cannot add the photo twice.
  const taskRef = useRef<{ id: string; prepared: Promise<PhotoResult> } | null>(null);

  const choose = (file: File | undefined) => {
    if (!file) {
      taskRef.current = null;
      setPhoto({ status: "none" });
      return;
    }
    const task = { id: crypto.randomUUID(), prepared: preparePhoto(file) };
    taskRef.current = task;
    setPhoto({ status: "preparing" });
    void task.prepared.then((result) => {
      if (taskRef.current !== task) return;
      setPhoto(result.ok ? { status: "ready" } : { status: "failed", message: result.message });
    });
  };

  const send = async (): Promise<WriteResult> => {
    const task = taskRef.current;
    const prepared = await task?.prepared;
    if (!task || !prepared?.ok) {
      const message = prepared && !prepared.ok ? prepared.message : "Bir fotoğraf seçin.";
      return {
        ok: false,
        status: 0,
        code: null,
        message: "Formdaki hataları düzeltin.",
        fieldErrors: { file: message },
      };
    }
    const body = new FormData();
    body.set("metadata", JSON.stringify({ id: task.id, owner, expectedVersion: openedVersion }));
    body.set("file", prepared.file);
    return sendWrite(API_PATH, "POST", csrfToken, body);
  };

  return (
    <WriteDialog
      title="Fotoğraf ekle"
      submitLabel="Ekle"
      send={send}
      openerRef={openerRef}
      onClose={onClose}
    >
      {(errors) => (
        <div>
          <Field
            label="Fotoğraf"
            name="file"
            hint="JPEG, PNG veya WebP. Herkese açık görünür; tanınabilir kişi içermesin."
            error={photo.status === "failed" ? photo.message : errors.file}
          >
            {(control) => (
              <input
                {...control}
                type="file"
                accept={PHOTO_ACCEPT}
                onChange={(event) => choose(event.currentTarget.files?.[0])}
                className={cn(inputClass, "py-2")}
              />
            )}
          </Field>
          <p role="status" className="text-sm text-muted">
            {photo.status === "preparing" ? "Fotoğraf hazırlanıyor…" : null}
          </p>
        </div>
      )}
    </WriteDialog>
  );
}
