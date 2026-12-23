import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getEditorSession } from "@/lib/editor/guard";
import { safeRedirectPath } from "@/lib/editor/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "Düzenleme girişi",
};

export default async function EditorLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const target = safeRedirectPath((await searchParams).next);
  if (await getEditorSession()) redirect(target);

  return (
    <div className="mx-auto max-w-sm rounded-xl border border-line bg-surface p-5 sm:p-6">
      <h1 className="text-lg font-semibold tracking-tight text-ink">Düzenleme girişi</h1>
      <p className="mt-1 text-sm text-muted">
        Kayıt eklemek veya değiştirmek için ortak parolayı girin.
      </p>
      <LoginForm target={target} />
    </div>
  );
}
