"use client";

import { useState } from "react";
import styles from "./page.module.css";

export interface FaqItem {
  question: string;
  answer: string;
}

interface LandingFaqProps {
  items: FaqItem[];
}

export function LandingFaq({ items }: LandingFaqProps) {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <div className={styles.faqList}>
      {items.map((item, idx) => {
        const isOpen = openIndex === idx;
        const panelId = `faq-panel-${idx}`;
        const buttonId = `faq-trigger-${idx}`;

        return (
          <div key={item.question} className={styles.faqItem}>
            <h3 className={styles.faqQuestionHeading}>
              <button
                id={buttonId}
                type="button"
                className={styles.faqTrigger}
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpenIndex(isOpen ? null : idx)}
              >
                <span>{item.question}</span>
                <span className={styles.faqIcon} aria-hidden="true">
                  {isOpen ? "−" : "+"}
                </span>
              </button>
            </h3>
            {isOpen && (
              <div
                id={panelId}
                role="region"
                aria-labelledby={buttonId}
                className={styles.faqAnswer}
              >
                <p>{item.answer}</p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
