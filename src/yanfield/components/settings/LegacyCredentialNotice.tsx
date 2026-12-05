"use client";

import * as React from "react";
import { AlertTriangle, X } from "lucide-react";
import { Button, IconButton } from "@/components/ui/kit";
import { openSettingsDialog } from "@/components/settings/open";
import { useApi, useDataChanged } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { SystemInfo } from "@/lib/types";

export function LegacyCredentialNotice() {
  const tr = useT();
  const { data, refresh } = useApi<SystemInfo>("/api/system");
  const [dismissed, setDismissed] = React.useState(false);

  useDataChanged(refresh, ["providers"]);

  const count = data?.unrecoverableLegacyCredentials ?? 0;
  if (dismissed || count <= 0) return null;

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[12px] text-ink"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <AlertTriangle className="size-3.5 shrink-0 text-gold" aria-hidden />
        <span className="min-w-0 leading-5">
          {tr(
            "检测到 {count} 条旧版加密凭据无法在当前设备解密，已自动清理以保证正常启动；书稿未受影响，请重新填写模型 API Key。",
            { count },
          )}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button size="sm" variant="secondary" onClick={() => openSettingsDialog("providers")}>
          {tr("前往模型服务")}
        </Button>
        <IconButton label={tr("关闭提示")} onClick={() => setDismissed(true)}>
          <X className="size-3.5" />
        </IconButton>
      </div>
    </div>
  );
}
