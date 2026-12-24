/** Pages under the "Deney" hub. The navigation marks "Deney" active on them. */
export const EXPERIMENT_LINKS = [
  {
    href: "/setup",
    label: "Kurulum",
    description: "Cihaz bağlantısı, ortam değişkenleri ve telefona yükleme",
  },
  {
    href: "/calibration",
    label: "Kalibrasyon",
    description: "Toprak nemi, su tutma, filtre ve multimetre denemeleri",
  },
  {
    href: "/electrodes",
    label: "Elektrotlar",
    description: "Saksılardaki elektrotların kaydı ve fotoğrafları",
  },
  {
    href: "/journal",
    label: "Günlük",
    description: "Gözlemler, sorunlar, müdahaleler ve yapılacaklar",
  },
  {
    href: "/notifications",
    label: "Bildirimler",
    description: "Cihaz ve saksılarla ilgili uyarılar",
  },
  {
    href: "/reports",
    label: "Raporlar",
    description: "Deney özetleri ve indirilebilir veriler",
  },
  {
    href: "/reports/corrections",
    label: "Düzeltme geçmişi",
    description: "Kayıtlarda yapılan değişiklikler ve silmeler",
  },
  {
    href: "/settings",
    label: "Ayarlar",
    description: "Deney bilgileri, ölçüm aralığı ve uyarı sınırları",
  },
] as const;

export function isExperimentPath(pathname: string): boolean {
  return ["/experiment", ...EXPERIMENT_LINKS.map((link) => link.href)].some(
    (href) => pathname === href || pathname.startsWith(`${href}/`),
  );
}
