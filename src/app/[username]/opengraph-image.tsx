import { ImageResponse } from "next/og";
import { getGiftShareMeta } from "@/lib/gifting/service";

export const runtime = "nodejs";
export const alt = "Gumdrup care list";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default async function GiftOpenGraphImage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const meta = await getGiftShareMeta(username);
  const displayName = meta?.displayName ?? "Someone special";
  const headerUrl = meta?.headerImageUrl ?? null;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#fff7f8",
          color: "#3b1230",
          padding: 56,
          fontFamily: "Georgia, serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 14,
              fontSize: 34,
              fontWeight: 700,
              letterSpacing: "-0.02em",
            }}
          >
            <div
              style={{
                width: 24,
                height: 24,
                borderRadius: 999,
                backgroundColor: "#ff77b3",
              }}
            />
            <span>Gumdrup</span>
          </div>
          <div
            style={{
              backgroundColor: "#f9dae0",
              padding: "10px 22px",
              borderRadius: 999,
              fontSize: 22,
              fontFamily: "sans-serif",
              color: "#3b1230",
            }}
          >
            Care wishlist
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 44,
            flex: 1,
            marginTop: 32,
            marginBottom: 32,
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              flex: 1,
              gap: 18,
            }}
          >
            <div
              style={{
                fontSize: 64,
                lineHeight: 1.08,
                fontWeight: 700,
                letterSpacing: "-0.02em",
              }}
            >
              Gift for {displayName}
            </div>
            <div
              style={{
                fontSize: 28,
                lineHeight: 1.4,
                fontFamily: "sans-serif",
                color: "#7a5a68",
              }}
            >
              Pick something thoughtful from her care list — Gumdrup handles
              wrapping and delivery.
            </div>
          </div>

          {headerUrl ? (
            <img
              src={headerUrl}
              alt={`${displayName}'s care list`}
              width={420}
              height={360}
              style={{
                width: 420,
                height: 360,
                objectFit: "cover",
                borderRadius: 28,
              }}
            />
          ) : (
            <div
              style={{
                width: 360,
                height: 340,
                borderRadius: 28,
                backgroundColor: "#f9dae0",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 16,
              }}
            >
              <div
                style={{
                  width: 112,
                  height: 112,
                  borderRadius: 999,
                  backgroundColor: "#ff77b3",
                }}
              />
              <div
                style={{
                  fontSize: 24,
                  fontFamily: "sans-serif",
                  color: "#3b1230",
                }}
              >
                Thoughtful care
              </div>
            </div>
          )}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 22,
            fontFamily: "sans-serif",
            color: "#7a5a68",
          }}
        >
          <span>No account needed to gift</span>
          <span
            style={{
              backgroundColor: "#ff77b3",
              color: "#fff7f8",
              padding: "12px 26px",
              borderRadius: 999,
              fontWeight: 600,
            }}
          >
            Open care list
          </span>
        </div>
      </div>
    ),
    { ...size },
  );
}
