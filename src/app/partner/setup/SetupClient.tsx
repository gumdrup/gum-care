"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LocationAutocomplete } from "@/components/LocationAutocomplete";
import type { PartnerStoreStatus } from "@/lib/db/collections";
import type { ResolvedPlace } from "@/lib/location/places";
import type { BankOption } from "@/lib/payments";
import {
  completeSetupAction,
  previewBankAccountAction,
  requestBankChangeAction,
  updateAddressAction,
} from "./actions";
import styles from "../partner.module.css";

interface SetupClientProps {
  storeId: string;
  storeName: string;
  status: PartnerStoreStatus;
  banks: BankOption[];
  current: {
    formattedAddress: string;
    placeId: string | null;
    area: string;
    city: string;
    lat: number | null;
    lng: number | null;
    phone: string;
    whatsappPhone: string;
    bankName: string;
    bankLast4: string;
    resolvedAccountName: string | null;
  };
  pendingBankChange: { bankName: string; bankLast4: string } | null;
}

function toAddress(place: ResolvedPlace) {
  return {
    placeId: place.placeId,
    formattedAddress: place.formattedAddress,
    area: place.area,
    city: place.city,
    countryCode: place.countryCode,
    lat: place.lat,
    lng: place.lng,
  };
}

/** Bank picker + account number, resolved straight away so the store sees and confirms the name. */
function BankFields(props: {
  storeId: string;
  banks: BankOption[];
  onResolved: (value: { bankCode: string; bankName: string; accountNumber: string; accountName: string } | null) => void;
}) {
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, startCheck] = useTransition();
  const bankName = props.banks.find((b) => b.code === bankCode)?.name ?? "";

  function reset() {
    setAccountName(null);
    props.onResolved(null);
  }

  function check() {
    setError(null);
    startCheck(async () => {
      const res = await previewBankAccountAction(props.storeId, { bankCode, bankName, accountNumber });
      if (!res.ok) {
        setError(res.error);
        reset();
        return;
      }
      setAccountName(res.value.accountName);
      props.onResolved({ bankCode, bankName, accountNumber, accountName: res.value.accountName });
    });
  }

  return (
    <div className={styles.stack}>
      <div className={styles.twoCol}>
        <label className={styles.field}>
          <span className={styles.label}>Bank</span>
          <select
            className={styles.input}
            value={bankCode}
            onChange={(e) => {
              setBankCode(e.target.value);
              reset();
            }}
            required
          >
            <option value="">Choose your bank</option>
            {props.banks.map((b) => (
              <option key={b.code} value={b.code}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span className={styles.label}>Account number</span>
          <input
            className={styles.input}
            inputMode="numeric"
            maxLength={10}
            value={accountNumber}
            onChange={(e) => {
              setAccountNumber(e.target.value.replace(/\D/g, ""));
              reset();
            }}
            required
          />
        </label>
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.secondaryBtn}
          disabled={!bankCode || accountNumber.length !== 10 || checking}
          onClick={check}
        >
          {checking ? "Checking…" : "Check account"}
        </button>
      </div>
      {error && <p className={styles.bannerWarn}>{error}</p>}
      {accountName && (
        <p className={styles.bannerInfo}>
          Account name: <strong>{accountName}</strong>. This must match your registered business name.
        </p>
      )}
    </div>
  );
}

export function SetupClient({ storeId, storeName, status, banks, current, pendingBankChange }: SetupClientProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [place, setPlace] = useState<ResolvedPlace | null>(null);
  const [phone, setPhone] = useState(current.phone);
  const [whatsappPhone, setWhatsappPhone] = useState(current.whatsappPhone);
  const [bank, setBank] = useState<{ bankCode: string; bankName: string; accountNumber: string; accountName: string } | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const isSetup = status === "invited" || status === "pending_activation";

  function done(message: string) {
    setSuccess(message);
    setError(null);
    router.refresh();
  }

  function submitSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!place) return setError("Pick your store address from the suggestions.");
    if (!bank || !confirmed) return setError("Check your account and confirm the account name.");
    startTransition(async () => {
      const res = await completeSetupAction(storeId, {
        address: toAddress(place),
        phone,
        whatsappPhone,
        bank: { bankCode: bank.bankCode, bankName: bank.bankName, accountNumber: bank.accountNumber },
        confirmedAccountName: true,
      });
      if (!res.ok) return setError(res.error);
      done("Thanks. Gumdrup will review and activate your store shortly.");
    });
  }

  function submitBankChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!bank || !confirmed) return setError("Check the new account and confirm the account name.");
    startTransition(async () => {
      const res = await requestBankChangeAction(storeId, { ...bank, confirmedAccountName: true });
      if (!res.ok) return setError(res.error);
      setBank(null);
      setConfirmed(false);
      done("Bank change sent for approval. You keep being paid into your current account until Gumdrup approves it.");
    });
  }

  function submitAddress() {
    if (!place) return;
    startTransition(async () => {
      const res = await updateAddressAction(storeId, toAddress(place));
      if (!res.ok) return setError(res.error);
      setPlace(null);
      done("Address updated.");
    });
  }

  const confirmBox = bank && (
    <label className={styles.field}>
      <span>
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> This is{" "}
        {storeName}&apos;s account and I want Gumdrup gifts paid into it.
      </span>
    </label>
  );

  return (
    <div className={styles.stack}>
      {error && (
        <p className={styles.bannerWarn} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.bannerOk} role="status">
          {success}
        </p>
      )}

      {isSetup ? (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{status === "invited" ? "Set up your store" : "Your setup details"}</h2>
          <p className={styles.subtitle}>
            Gifts for your customers are paid straight into this account at the moment a friend pays.
          </p>
          {status === "pending_activation" && current.resolvedAccountName && (
            <p className={styles.bannerInfo}>
              Waiting for activation · {current.bankName} ••••{current.bankLast4} ({current.resolvedAccountName}) ·{" "}
              {current.formattedAddress}. You can resubmit below if anything is wrong.
            </p>
          )}
          <form className={styles.form} onSubmit={submitSetup}>
            <LocationAutocomplete
              label="Store address"
              placeholder="Search your street or building"
              mode="store"
              value={place}
              onSelect={setPlace}
            />
            <div className={styles.twoCol}>
              <label className={styles.field}>
                <span className={styles.label}>Store phone</span>
                <input className={styles.input} value={phone} onChange={(e) => setPhone(e.target.value)} required />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>WhatsApp for delivery alerts</span>
                <input className={styles.input} value={whatsappPhone} onChange={(e) => setWhatsappPhone(e.target.value)} required />
              </label>
            </div>
            <BankFields storeId={storeId} banks={banks} onResolved={(v) => { setBank(v); setConfirmed(false); }} />
            {confirmBox}
            <div className={styles.actions}>
              <button type="submit" className={styles.primaryBtn} disabled={pending}>
                {pending ? "Saving…" : "Submit for activation"}
              </button>
            </div>
          </form>
        </section>
      ) : (
        <>
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>Bank account</h2>
            <p className={styles.subtitle}>
              Currently paid into {current.bankName} ••••{current.bankLast4}
              {current.resolvedAccountName ? ` (${current.resolvedAccountName})` : ""}.
            </p>
            {pendingBankChange ? (
              <p className={styles.bannerInfo}>
                Waiting for Gumdrup to approve a change to {pendingBankChange.bankName} ••••{pendingBankChange.bankLast4}.
                Your current account stays active until then.
              </p>
            ) : (
              <form className={styles.form} onSubmit={submitBankChange}>
                <BankFields storeId={storeId} banks={banks} onResolved={(v) => { setBank(v); setConfirmed(false); }} />
                {confirmBox}
                <div className={styles.actions}>
                  <button type="submit" className={styles.primaryBtn} disabled={pending}>
                    Request bank change
                  </button>
                </div>
              </form>
            )}
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>Store address</h2>
            <p className={styles.subtitle}>{current.formattedAddress}</p>
            <LocationAutocomplete
              label="New store address"
              placeholder="Search your street or building"
              mode="store"
              value={place}
              onSelect={setPlace}
            />
            <div className={styles.actions}>
              <button type="button" className={styles.secondaryBtn} disabled={!place || pending} onClick={submitAddress}>
                Save address
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
