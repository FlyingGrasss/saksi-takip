"use client";

import { useRouter } from "next/navigation";
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ComponentProps,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from "react";
import { cn } from "@/lib/cn";
import { MAX_FILE_BYTES } from "@/lib/experiment/body";
import {
  LAB_GROUP_LABELS,
  LAB_PARAMETERS,
  MAX_LAB_PARAMETERS,
  assetUrl,
  labParameterMeta,
  type AssetDto,
  type LabParameterGroup,
  type LabResultDto,
} from "@/lib/experiment/contracts";
import {
  LAB_SAMPLES,
  describeLabRequest,
  failureOutcome,
  hasOtherLabErrors,
  hasOtherLabValues,
  labFormFields,
  labFormState,
  newCustomParameter,
  parseSample,
  planLabCreate,
  sameLabRequest,
  settleLabCreate,
  textureSumOff,
  toFormErrors,
  validateLabForm,
  type LabFormErrors,
  type LabFormParameter,
  type LabFormState,
  type LabSaveRequest,
  type SampleLabels,
} from "@/lib/experiment/lab";
import { ConfirmDialog } from "./confirm-dialog";
import { loadLabResult, sendLabRequest } from "./send";
import { controlClass, primaryButton, secondaryButton } from "./styles";

const OTHER_GROUPS = (Object.keys(LAB_GROUP_LABELS) as LabParameterGroup[]).filter(
  (group) => group !== "main",
);
const labelClass = "text-xs font-medium text-ink";

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} className="mt-1 text-xs text-danger">
      {message}
    </p>
  ) : null;
}

function TextField({
  label,
  error,
  className,
  ...input
}: { label: string; error?: string } & ComponentProps<"input">) {
  const id = useId();
  return (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <input
        id={id}
        autoComplete="off"
        {...input}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={controlClass}
      />
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

function ParameterFields({
  parameter,
  errors,
  textKeyboard,
  onChange,
  onRemove,
}: {
  parameter: LabFormParameter;
  errors: LabFormErrors;
  textKeyboard: boolean;
  onChange: (change: Partial<LabFormParameter>) => void;
  onRemove?: () => void;
}) {
  const listId = useId();
  const meta = labParameterMeta(parameter.key);
  const isText = parameter.custom || meta?.input === "text";
  const hasUnit = parameter.custom || (meta?.units.length ?? 0) > 0;
  const error = (field: string) => errors[`${parameter.key}.${field}`];

  return (
    <fieldset className="min-w-0 border-t border-line py-3">
      <legend className="float-left mb-2 w-full text-sm font-medium text-ink">
        {parameter.label || "Yeni parametre"}
      </legend>
      <div className="clear-both grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
        {parameter.custom ? (
          <TextField
            label="Parametre adı"
            className="col-span-2 sm:col-span-4"
            value={parameter.label}
            maxLength={80}
            error={error("label")}
            onChange={(event) => onChange({ label: event.target.value })}
          />
        ) : null}
        <TextField
          label="Değer"
          className={hasUnit ? undefined : "col-span-2"}
          value={parameter.value}
          maxLength={isText ? 120 : 64}
          inputMode={isText || textKeyboard ? "text" : "decimal"}
          error={error("value")}
          onChange={(event) => onChange({ value: event.target.value })}
        />
        {hasUnit ? (
          <TextField
            label="Birim"
            value={parameter.unit}
            maxLength={32}
            list={meta && meta.units.length > 1 ? listId : undefined}
            error={error("unit")}
            onChange={(event) => onChange({ unit: event.target.value })}
          />
        ) : null}
        {meta && meta.units.length > 1 ? (
          <datalist id={listId}>
            {meta.units.map((unit) => (
              <option key={unit} value={unit} />
            ))}
          </datalist>
        ) : null}
        <TextField
          label="Yöntem"
          className="col-span-2"
          value={parameter.method}
          maxLength={160}
          error={error("method")}
          onChange={(event) => onChange({ method: event.target.value })}
        />
      </div>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`${parameter.label || "Yeni parametre"}: parametreyi kaldır`}
          className="mt-2 min-h-8 text-xs font-medium text-danger underline underline-offset-2"
        >
          Parametreyi kaldır
        </button>
      ) : null}
    </fieldset>
  );
}

/** The stored record a save changes. `asset` is null when only its existence is known. */
type Target = { id: string; version: number; hasAsset: boolean; asset: AssetDto | null };

const UNKNOWN_CREATE =
  "Yanıt alınamadı. Kayıt ulaşmış olabilir. Değiştirmeden Kaydet'e yeniden basarsanız ikinci bir kayıt oluşmaz.";
const UNKNOWN_EDIT = "Yanıt alınamadı. Değişiklik ulaşmış olabilir. Kaydet'e yeniden basın.";
const CREATE_CONFLICT =
  "Bu formun ilk hâli daha önce kaydedildi ve listede. Değişiklik yapmak için listedeki kaydı düzenleyin.";
const EDIT_CONFLICT = "Kayıt siz düzenlerken değişti. Yazdıklarınız duruyor ama kaydedilmedi.";
const EDIT_CONFLICT_AFTER_UNKNOWN =
  "Kayıt değişmiş. Yanıtı alınamayan önceki denemeniz kaydedilmiş olabilir. Yazdıklarınız duruyor.";
const EDIT_MISSING =
  "Kayıt bulunamadı, silinmiş olabilir. Yazdıklarınız kaydedilmedi ama formda duruyor.";

/** Creates when `result` is null, otherwise edits that record. */
export function LabForm({
  result,
  csrfToken,
  labels,
  unresolved,
  onUnresolved,
  onReload,
  onClose,
}: {
  result: LabResultDto | null;
  csrfToken: string;
  labels: SampleLabels;
  /** A create whose answer was lost: it may or may not be stored. Null for edits. */
  unresolved: LabSaveRequest | null;
  onUnresolved: Dispatch<SetStateAction<LabSaveRequest | null>>;
  /** Replaces this form with one for the given record. */
  onReload: (result: LabResultDto) => void;
  onClose: (savedId: string | null) => void;
}) {
  const id = useId();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const reloadRef = useRef<HTMLButtonElement>(null);
  const resendRef = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);

  /** The lost create this form was reopened with. */
  const [reopened] = useState(unresolved);
  // The same id even after a definitive answer: it may already be stored.
  const [operationId, setOperationId] = useState<string>(
    () => reopened?.id ?? crypto.randomUUID(),
  );
  const [target, setTarget] = useState<Target | null>(
    result && {
      id: result.id,
      version: result.version,
      hasAsset: result.asset !== null,
      asset: result.asset,
    },
  );
  const [unknownEdit, setUnknownEdit] = useState(false);

  const [initial] = useState(() => reopened?.state ?? labFormState(result));
  const [state, setState] = useState<LabFormState>(initial);
  const [othersOpen, setOthersOpen] = useState(() => hasOtherLabValues(initial));
  const [commonMethod, setCommonMethod] = useState("");
  const [textKeyboard, setTextKeyboard] = useState(false);
  const [file, setFile] = useState<File | null>(reopened?.file ?? null);
  const [removeAsset, setRemoveAsset] = useState(false);

  const [errors, setErrors] = useState<LabFormErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<"login" | "reload" | "refresh" | null>(null);
  const [dialog, setDialog] = useState<"discard" | "resend" | "close" | "reload" | null>(null);
  const [listStale, setListStale] = useState(false);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, startTransition] = useTransition();

  const pending = sending || refreshing;
  const asset = target?.asset ?? null;
  const hasAsset = target?.hasAsset ?? false;
  const dirty = reopened !== null || state !== initial || file !== null || removeAsset;

  useEffect(() => {
    const first = formRef.current?.querySelector<HTMLElement>("[data-first-field]");
    (resendRef.current ?? first)?.focus();
  }, []);

  // Runs once the controls are enabled again, since disabling drops the focus.
  useEffect(() => {
    if (sending || (!notice && Object.keys(errors).length === 0)) return;
    const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (invalid ?? submitRef.current)?.focus();
  }, [errors, notice, sending]);

  /** Opens the closed section with the error, so the invalid field can take the focus. */
  const showErrors = (found: LabFormErrors) => {
    setErrors(found);
    if (hasOtherLabErrors(found)) setOthersOpen(true);
  };

  const update = (change: Partial<LabFormState>) =>
    setState((current) => ({ ...current, ...change }));

  const updateParameter = (key: string, change: Partial<LabFormParameter>) =>
    setState((current) => ({
      ...current,
      parameters: current.parameters.map((item) =>
        item.key === key ? { ...item, ...change } : item,
      ),
    }));

  const applyMethod = () => {
    const method = commonMethod.trim();
    if (!method) return;
    setState((current) => ({
      ...current,
      parameters: current.parameters.map((item) => ({ ...item, method })),
    }));
  };

  const clearFile = () => {
    setFile(null);
    if (fileRef.current) fileRef.current.value = "";
    fileRef.current?.focus();
  };

  const buildRequest = (createId = operationId): LabSaveRequest => {
    const fields = labFormFields(state);
    const metadata = target
      ? { ...fields, expectedVersion: target.version, removeAsset: removeAsset && !file }
      : { ...fields, id: createId };
    return {
      id: target?.id ?? createId,
      metadata: JSON.stringify(metadata),
      file,
      state,
      parameters: fields.parameters,
    };
  };

  /**
   * The lost create is stored after all, but the form has moved on since. The
   * rest of the draft becomes an edit of that record instead of a second one.
   */
  const continueAsEdit = (saved: LabSaveRequest) => {
    // Version 1 is what was sent; if someone changed it since, saving conflicts.
    setTarget({ id: saved.id, version: 1, hasAsset: saved.file !== null, asset: null });
    if (saved.file && file === saved.file) {
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
    } else if (saved.file && !file) {
      setRemoveAsset(true);
    }
    setNotice(
      "İlk hâli kaydedildi. Sonraki değişiklikleriniz henüz kaydedilmedi; bu kayda işlemek için Kaydet'e basın.",
    );
    setListStale(true);
  };

  const send = async (request: LabSaveRequest) => {
    if (busy.current) return;
    busy.current = true;
    setDialog(null);
    setSending(true);
    setErrors({});
    setNotice(null);
    setRecovery(null);

    const editing = target !== null;
    const draftDiffers = !sameLabRequest(request, buildRequest(request.id));
    const body = new FormData();
    body.set("metadata", request.metadata);
    if (request.file) body.set("file", request.file);
    const response = await sendLabRequest(
      target ? `/api/lab-results/${target.id}` : "/api/lab-results",
      csrfToken,
      { method: target ? "PATCH" : "POST", body },
    );

    busy.current = false;
    setSending(false);

    const outcome = response.ok ? "saved" : failureOutcome(response);
    onUnresolved((current) => settleLabCreate(current, request, { editing, outcome }));

    if (response.ok) {
      if (!target && draftDiffers) {
        continueAsEdit(request);
        return;
      }
      startTransition(() => {
        router.refresh();
        onClose(request.id);
      });
      return;
    }

    const next = toFormErrors(response.fields, request.parameters);
    if (Object.keys(next).length === 0) next.form = response.message;

    if (outcome === "unknown") {
      setListStale(true);
      next.form = target ? UNKNOWN_EDIT : UNKNOWN_CREATE;
      if (target) setUnknownEdit(true);
    }

    // No refresh on a conflict: the user decides when the draft may go.
    if (response.status === 409) {
      setListStale(true);
      next.form = !target
        ? CREATE_CONFLICT
        : unknownEdit
          ? EDIT_CONFLICT_AFTER_UNKNOWN
          : EDIT_CONFLICT;
      setRecovery(target ? "reload" : "refresh");
    } else if (response.status === 404 && target) {
      setListStale(true);
      next.form = EDIT_MISSING;
      setRecovery("reload");
    } else if (response.status === 401) {
      setRecovery("login");
    } else if (response.code === "forbidden") {
      // A login in another tab replaced the token; this only fetches the new one.
      router.refresh();
    }
    showErrors(next);
  };

  /** Shows what is wrong with the draft; true when it can be sent. */
  const validate = () => {
    const { errors: found } = validateLabForm(state, file !== null || (hasAsset && !removeAsset));
    if (file && file.size > MAX_FILE_BYTES) found.file = "Dosya en fazla 4 MB olabilir.";
    if (Object.keys(found).length === 0) return true;
    showErrors(found);
    return false;
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || !validate()) return;

    const plan = planLabCreate(unresolved, operationId, buildRequest);
    if (plan.action === "ask") setDialog("resend");
    else void send(plan.request);
  };

  const sendAsNew = () => {
    setDialog(null);
    if (pending || !validate()) return;
    const nextId = crypto.randomUUID();
    setOperationId(nextId);
    onUnresolved(null);
    void send(buildRequest(nextId));
  };

  const close = () => {
    if (listStale) router.refresh();
    onClose(null);
  };

  const requestClose = () => {
    if (unresolved) setDialog("close");
    else if (dirty) setDialog("discard");
    else close();
  };

  const reload = async () => {
    if (!target || loading) return;
    setLoading(true);
    setLoadError(null);
    const current = await loadLabResult(target.id);
    setLoading(false);
    if (current === "missing") {
      setLoadError("Kayıt bulunamadı, silinmiş olabilir. Yazdıklarınız formda duruyor.");
    } else if (current === null) {
      setLoadError("Güncel kayıt yüklenemedi. Tekrar deneyin.");
    } else {
      router.refresh();
      onReload(current);
    }
  };

  const customParameters = state.parameters.filter((item) => item.custom);
  const byKey = new Map(state.parameters.map((item) => [item.key, item]));
  const textureSum = textureSumOff(state);
  const groupFields = (group: LabParameterGroup) =>
    LAB_PARAMETERS.filter((meta) => meta.group === group).map((meta) => {
      const parameter = byKey.get(meta.key);
      return parameter ? (
        <Fragment key={meta.key}>
          <ParameterFields
            parameter={parameter}
            errors={errors}
            textKeyboard={textKeyboard}
            onChange={(change) => updateParameter(meta.key, change)}
          />
          {meta.key === "clay" ? (
            <div role="status">
              {textureSum !== null ? (
                <p className="mb-3 rounded-lg border border-warn-line bg-warn-surface px-3 py-2 text-xs text-warn-strong">
                  Kum, silt ve kil toplamı %{textureSum.toLocaleString("tr-TR")}. Genellikle 100
                  olur; rapordaki değerleri kontrol edin. Yine de kaydedebilirsiniz.
                </p>
              ) : null}
            </div>
          ) : null}
        </Fragment>
      ) : null;
    });
  const hasFieldErrors = Object.keys(errors).some((key) => key !== "form");
  const summary =
    errors.form ?? (hasFieldErrors ? "İşaretli alanları düzeltip tekrar deneyin." : null);

  return (
    <form
      ref={formRef}
      // method="post" keeps values out of the URL if scripting fails.
      method="post"
      noValidate
      onSubmit={handleSubmit}
      aria-labelledby={`${id}-title`}
      className="rounded-xl border border-line bg-surface p-4 sm:p-5"
    >
      <h2 id={`${id}-title`} className="text-base font-semibold text-ink">
        {target ? "Sonucu düzenle" : "Yeni laboratuvar sonucu"}
      </h2>

      {reopened && unresolved ? (
        <section
          aria-labelledby={`${id}-unresolved`}
          className="mt-4 rounded-lg border border-warn-line bg-warn-surface px-3 py-3 text-sm text-warn-strong"
        >
          <h3 id={`${id}-unresolved`} className="font-semibold">
            Önceki kayıt ulaşmış olabilir
          </h3>
          <p id={`${id}-unresolved-text`} className="mt-1 [overflow-wrap:anywhere]">
            {describeLabRequest(unresolved)}
            {unresolved.file ? ` (PDF: ${unresolved.file.name})` : ""}. Önce onu yeniden gönderin;
            ikinci bir kayıt oluşmaz. Formu yeni kayıt olarak gönderirseniz aynı sonuç iki kez
            görünebilir.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              ref={resendRef}
              type="button"
              disabled={pending}
              onClick={() => void send(unresolved)}
              aria-describedby={`${id}-unresolved ${id}-unresolved-text`}
              className={primaryButton}
            >
              Önceki kaydı yeniden gönder
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={sendAsNew}
              aria-describedby={`${id}-unresolved-text`}
              className={secondaryButton}
            >
              Yeni kayıt olarak gönder
            </button>
          </div>
        </section>
      ) : null}

      {/* Disabled as a whole: nothing typed during a save can be lost. */}
      <fieldset disabled={pending} className="min-w-0">
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="min-w-0">
            <label htmlFor={`${id}-sample`} className={labelClass}>
              Numune (zorunlu)
            </label>
            <select
              id={`${id}-sample`}
              data-first-field
              required
              value={state.sample}
              onChange={(event) => update({ sample: parseSample(event.target.value) ?? "" })}
              aria-invalid={errors.sample ? true : undefined}
              aria-describedby={errors.sample ? `${id}-sample-error` : undefined}
              className={controlClass}
            >
              <option value="">Seçin</option>
              {LAB_SAMPLES.map((sample) => (
                <option key={sample} value={sample}>
                  {labels[sample]}
                </option>
              ))}
            </select>
            <FieldError id={`${id}-sample-error`} message={errors.sample} />
          </div>
          <TextField
            label="Laboratuvar adı (zorunlu)"
            required
            maxLength={120}
            value={state.laboratoryName}
            error={errors.laboratoryName}
            onChange={(event) => update({ laboratoryName: event.target.value })}
          />
          <TextField
            label="Analiz tarihi (zorunlu)"
            type="date"
            required
            min="2000-01-01"
            max="2100-12-31"
            value={state.analysisDate}
            error={errors.analysisDate}
            onChange={(event) => update({ analysisDate: event.target.value })}
          />
        </div>

        <section aria-labelledby={`${id}-pdf`} className="mt-6">
          <h3 id={`${id}-pdf`} className="text-sm font-semibold text-ink">
            PDF raporu (isteğe bağlı)
          </h3>
          <p
            id={`${id}-privacy`}
            className="mt-2 rounded-lg border border-warn-line bg-warn-surface px-3 py-2 text-xs text-warn-strong"
          >
            Yüklenen raporları herkes indirebilir. Yüklemeden önce ad, telefon ve adres gibi kişisel
            bilgileri rapordan çıkarın.
          </p>
          {hasAsset ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              {file ? (
                <span className="text-muted">Kaydedince mevcut PDF yenisiyle değişir.</span>
              ) : removeAsset ? (
                <span className="text-muted">Kaydedince mevcut PDF kaldırılır.</span>
              ) : !asset ? (
                <span className="text-muted">PDF kaydedildi.</span>
              ) : (
                <a
                  href={assetUrl(asset)}
                  download
                  className="font-medium text-ink underline underline-offset-2"
                >
                  Mevcut PDF
                </a>
              )}
              {file ? null : (
                <button
                  type="button"
                  onClick={() => setRemoveAsset((current) => !current)}
                  className="min-h-8 font-medium text-ink underline underline-offset-2"
                >
                  {removeAsset ? "PDF kalsın" : "PDF'yi kaldır"}
                </button>
              )}
            </div>
          ) : null}
          <label htmlFor={`${id}-file`} className={cn(labelClass, "mt-3 block")}>
            {hasAsset ? "Yeni PDF seç (en fazla 4 MB)" : "PDF seç (en fazla 4 MB)"}
          </label>
          <input
            ref={fileRef}
            id={`${id}-file`}
            type="file"
            accept="application/pdf,.pdf"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            aria-invalid={errors.file ? true : undefined}
            aria-describedby={cn(`${id}-privacy`, errors.file && `${id}-file-error`)}
            className="mt-1 block w-full min-w-0 text-base text-ink file:mr-3 file:min-h-10 file:rounded-lg file:border file:border-solid file:border-line file:bg-surface file:px-3 file:text-sm file:font-medium"
          />
          <FieldError id={`${id}-file-error`} message={errors.file} />
          {file && file === reopened?.file ? (
            // The browser's file field cannot be refilled, so it looks empty.
            <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
              Önceki gönderimdeki PDF seçili: {file.name}
            </p>
          ) : null}
          {file ? (
            <button
              type="button"
              onClick={clearFile}
              className="mt-1 min-h-8 text-sm font-medium text-ink underline underline-offset-2"
            >
              Dosya seçimini temizle
            </button>
          ) : null}
        </section>

        <section aria-labelledby={`${id}-parameters`} className="mt-6">
          <h3 id={`${id}-parameters`} className="text-sm font-semibold text-ink">
            Parametreler
          </h3>
          <p className="mt-1 text-xs text-muted">
            Ölçülmeyen parametrelerin değerini boş bırakın. Değer girilen her parametre için yöntem
            zorunludur; raporda yazmıyorsa “Belirtilmedi” yazıp tümüne uygulayın.
          </p>

          <div className="mt-3 flex flex-wrap items-end gap-2">
            <TextField
              label="Ortak yöntem"
              className="min-w-48 flex-1"
              maxLength={160}
              value={commonMethod}
              onChange={(event) => setCommonMethod(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                applyMethod();
              }}
            />
            <button
              type="button"
              onClick={applyMethod}
              disabled={!commonMethod.trim()}
              className={secondaryButton}
            >
              Tümüne uygula
            </button>
          </div>
          <label className="mt-3 flex min-h-8 items-center gap-2 text-xs text-ink">
            <input
              type="checkbox"
              checked={textKeyboard}
              onChange={(event) => setTextKeyboard(event.target.checked)}
              className="size-4 shrink-0"
            />
            “&lt;0,5” gibi değerler için metin klavyesi kullan
          </label>

          <div className="mt-5">
            <h4 className="mb-2 text-xs font-semibold text-muted">{LAB_GROUP_LABELS.main}</h4>
            {groupFields("main")}
          </div>

          <details
            open={othersOpen}
            onToggle={(event) => setOthersOpen(event.currentTarget.open)}
            className="mt-4 border-t border-line pt-2"
          >
            <summary className="cursor-pointer py-2 text-sm font-medium text-ink">
              Diğer parametreler
            </summary>
            {OTHER_GROUPS.map((group) => (
              <div key={group} className="mt-3">
                <h4 className="mb-2 text-xs font-semibold text-muted">{LAB_GROUP_LABELS[group]}</h4>
                {groupFields(group)}
              </div>
            ))}

            <div className="mt-3">
              <h4 className="mb-2 text-xs font-semibold text-muted">Özel parametreler</h4>
              {customParameters.map((parameter) => (
                <ParameterFields
                  key={parameter.key}
                  parameter={parameter}
                  errors={errors}
                  textKeyboard={textKeyboard}
                  onChange={(change) => updateParameter(parameter.key, change)}
                  onRemove={() => {
                    update({ parameters: state.parameters.filter((item) => item !== parameter) });
                    addRef.current?.focus();
                  }}
                />
              ))}
              <button
                ref={addRef}
                type="button"
                disabled={state.parameters.length >= MAX_LAB_PARAMETERS}
                onClick={() =>
                  update({
                    parameters: [...state.parameters, newCustomParameter(commonMethod.trim())],
                  })
                }
                className={secondaryButton}
              >
                Özel parametre ekle
              </button>
            </div>
          </details>
        </section>
      </fieldset>

      <div role="status">
        {notice ? (
          <p className="mt-5 rounded-lg border border-ok-line bg-ok-surface px-3 py-2 text-sm text-ok">
            {notice}
          </p>
        ) : null}
      </div>
      <div role="alert">
        {summary ? (
          <p className="mt-5 rounded-lg border border-danger-line bg-danger-surface px-3 py-2 text-sm text-danger">
            {summary}
            {recovery === "login" ? (
              <>
                {" "}
                <a
                  href="/editor/login?next=/lab-results"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium underline underline-offset-2"
                >
                  Yeni sekmede giriş yap
                </a>
              </>
            ) : null}
          </p>
        ) : null}
      </div>

      {recovery === "reload" || recovery === "refresh" ? (
        <button
          ref={reloadRef}
          type="button"
          disabled={pending}
          onClick={() => {
            if (recovery === "refresh") {
              router.refresh();
              return;
            }
            setLoadError(null);
            setDialog("reload");
          }}
          className={cn(secondaryButton, "mt-3")}
        >
          {recovery === "reload" ? "Güncel kaydı yükle" : "Listeyi yenile"}
        </button>
      ) : null}

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button
          ref={cancelRef}
          type="button"
          disabled={pending}
          onClick={requestClose}
          className={secondaryButton}
        >
          Vazgeç
        </button>
        <button
          ref={submitRef}
          type="submit"
          disabled={pending}
          aria-busy={pending}
          className={primaryButton}
        >
          {pending ? "Kaydediliyor…" : "Kaydet"}
        </button>
      </div>

      {dialog === "discard" ? (
        <ConfirmDialog
          title="Girilenler silinsin mi?"
          description="Bu formda kaydedilmemiş bilgiler var."
          confirmLabel="Kaydetmeden kapat"
          openerRef={cancelRef}
          onCancel={() => setDialog(null)}
          onConfirm={close}
        />
      ) : null}
      {dialog === "reload" ? (
        <ConfirmDialog
          title="Güncel kayıt yüklensin mi?"
          description="Bu formda yazdıklarınız ve seçtiğiniz PDF silinir, yerine kaydın güncel hâli gelir."
          confirmLabel={loading ? "Yükleniyor…" : "Yazdıklarımı sil ve yükle"}
          pending={loading}
          error={loadError}
          openerRef={reloadRef}
          onCancel={() => setDialog(null)}
          onConfirm={() => void reload()}
        />
      ) : null}
      {unresolved && (dialog === "resend" || dialog === "close") ? (
        <ConfirmDialog
          title="Önceki kayıt ulaşmış olabilir"
          description={
            dialog === "resend"
              ? "Önce ilk gönderdiğiniz hâli yeniden gönderin; ikinci bir kayıt oluşmaz. Sonraki değişiklikleriniz formda kalır. Yeni kayıt olarak gönderirseniz aynı sonuç iki kez görünebilir."
              : "Emin olmak için ilk gönderdiğiniz hâli yeniden gönderin; ikinci bir kayıt oluşmaz. Kapatırsanız bu hâl, sayfadan ayrılana veya sayfayı yenileyene kadar saklanır ve formu açınca yeniden gönderebilirsiniz. Sonradan yaptığınız değişiklikler saklanmaz."
          }
          confirmLabel="İlk hâlini yeniden gönder"
          cancelLabel="Forma dön"
          danger={false}
          alternative={
            dialog === "resend"
              ? { label: "Yeni kayıt olarak gönder", onClick: sendAsNew }
              : { label: "Yine de kapat", onClick: close }
          }
          openerRef={dialog === "resend" ? submitRef : cancelRef}
          onCancel={() => setDialog(null)}
          onConfirm={() => void send(unresolved)}
        />
      ) : null}
    </form>
  );
}
