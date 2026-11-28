"use client";

import * as React from "react";
import { OPEN_SPARK_EVENT, markSparkHostReady, markSparkHostUnready, takeQueuedSpark, type OpenSparkDetail } from "./open";
import { SparkInbox } from "./SparkInbox";

export function SparkInboxHost() {
  const [open, setOpen] = React.useState(false);
  const [detail, setDetail] = React.useState<OpenSparkDetail>({});

  React.useEffect(() => {
    markSparkHostReady();
    const queued = takeQueuedSpark();
    if (queued) { setDetail(queued); setOpen(true) }
    const handler = (event: Event) => {
      setDetail((event as CustomEvent<OpenSparkDetail>).detail ?? {});
      setOpen(true);
    };
    window.addEventListener(OPEN_SPARK_EVENT, handler);
    return () => {
      markSparkHostUnready();
      window.removeEventListener(OPEN_SPARK_EVENT, handler);
    };
  }, []);

  return <SparkInbox open={open} onClose={() => setOpen(false)} novelId={detail.novelId} chapterId={detail.chapterId} />
}
