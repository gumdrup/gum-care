"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { PartnerDeliveryOrderDto } from "@/lib/personal-shopper/service";
import { PartnerDeliveriesTab } from "../PartnerDeliveriesTab";

interface DeliveriesRouteClientProps {
  storeId: string;
  initialDeliveries: PartnerDeliveryOrderDto[];
}

export function DeliveriesRouteClient({
  storeId,
  initialDeliveries,
}: DeliveriesRouteClientProps) {
  const router = useRouter();
  const [deliveries, setDeliveries] =
    useState<PartnerDeliveryOrderDto[]>(initialDeliveries);

  return (
    <PartnerDeliveriesTab
      storeId={storeId}
      deliveries={deliveries}
      onDeliveriesChange={(next) => {
        setDeliveries(next);
        router.refresh();
      }}
    />
  );
}
