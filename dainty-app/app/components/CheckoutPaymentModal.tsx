'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
  Truck,
  Upload,
  User,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { submitOrderPayment } from '../../lib/orderApi';
import { fetchCheckoutDetails } from '../../lib/wishlist';
import { uploadAndSavePaymentReceipt } from '../../lib/receiptUpload';
import { WhatsAppIcon } from './WhatsAppIcon';

export type CustomerInfo = {
  name: string;
  phone: string;
  location: string;
  email?: string;
  address?: string;
  city?: string;
};

type CheckoutPaymentModalProps = {
  isOpen: boolean;
  onClose: () => void;
  orderId: string;
  amount: number;
  totalPieces: number;
  shippingMethod: 'air' | 'sea';
  shippingTimeline?: string;
  initialStep?: 'info' | 'bank' | 'thankyou';
  initialCustomer?: Partial<CustomerInfo>;
  whatsappNumber?: string | null;
  onSaveOrderInfo?: (customer: CustomerInfo) => Promise<void>;
  onPaymentSubmitted?: (orderId: string, customer?: CustomerInfo, receiptUrl?: string | null) => Promise<void> | void;
  onSendWhatsApp?: (customer: CustomerInfo) => void;
};

export const BANK_DETAILS = {
  bankName: 'Moniepoint MFB',
  accountNumber: '5056794249',
  accountName: 'Hamdalah Damilola Bakinde',
};

export default function CheckoutPaymentModal({
  isOpen,
  onClose,
  orderId: liveOrderId,
  amount: liveAmount,
  totalPieces: liveTotalPieces,
  shippingMethod,
  shippingTimeline,
  initialStep = 'info',
  initialCustomer,
  whatsappNumber,
  onSaveOrderInfo,
  onPaymentSubmitted,
  onSendWhatsApp,
}: CheckoutPaymentModalProps) {
  const [step, setStep] = useState<'info' | 'bank' | 'thankyou'>(initialStep);

  // Prepopulate from props or localStorage
  const [name, setName] = useState(() => {
    if (initialCustomer?.name) return initialCustomer.name;
    if (typeof window !== 'undefined') {
      return localStorage.getItem('dainty_customer_name') || '';
    }
    return '';
  });
  const [phone, setPhone] = useState(() => {
    if (initialCustomer?.phone) return initialCustomer.phone;
    if (typeof window !== 'undefined') {
      return localStorage.getItem('dainty_customer_phone') || '';
    }
    return '';
  });
  const [location, setLocation] = useState(() => {
    if (initialCustomer?.location) return initialCustomer.location;
    if (initialCustomer?.address) return initialCustomer.address;
    if (typeof window !== 'undefined') {
      return localStorage.getItem('dainty_customer_location') || '';
    }
    return '';
  });

  const [email, setEmail] = useState(() => {
    if (initialCustomer?.email) return initialCustomer.email;
    if (typeof window !== 'undefined') {
      return localStorage.getItem('dainty_customer_email') || '';
    }
    return '';
  });

  // Signed in with email: fill in the details saved on the account (any device)
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetchCheckoutDetails().then((saved) => {
      if (!active || !saved) return;
      setName((v) => v || saved.name);
      setPhone((v) => v || saved.phone);
      setLocation((v) => v || saved.location);
      setEmail((v) => v || saved.email);
    });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const [formError, setFormError] = useState<string | null>(null);
  const [copiedAcc, setCopiedAcc] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Receipt state
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [isUploadingReceipt, setIsUploadingReceipt] = useState(false);
  const [receiptUploadSuccess, setReceiptUploadSuccess] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  // Keep the order number fixed once the customer says they've paid. The cart empties at that
  // point and the store would otherwise hand this window a placeholder number, so the receipt,
  // reference and Track Order link must keep using the real order.
  const [paid, setPaid] = useState<{ orderId: string; amount: number; totalPieces: number } | null>(null);
  if (!isOpen && (paid || step === 'thankyou' || receiptUrl || receiptUploadSuccess || receiptError)) {
    // Closed after paying: the next checkout starts fresh with its own order number
    setPaid(null);
    if (step === 'thankyou') setStep(initialStep);
    setReceiptUrl(null);
    setReceiptUploadSuccess(false);
    setReceiptError(null);
  }
  const orderId = paid?.orderId || liveOrderId;
  const amount = paid ? paid.amount : liveAmount;
  const totalPieces = paid ? paid.totalPieces : liveTotalPieces;

  if (!isOpen) return null;

  const cleanStoreWhatsApp = (whatsappNumber || '').replace(/[^0-9]/g, '');

  function validateInfo(): CustomerInfo | null {
    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    const trimmedLoc = location.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedName) {
      setFormError('Please enter your full name.');
      return null;
    }
    if (!trimmedPhone || trimmedPhone.length < 7) {
      setFormError('Please enter a valid phone number or WhatsApp number.');
      return null;
    }
    if (!trimmedLoc) {
      setFormError('Please enter your delivery location (e.g. Ikeja, Lagos).');
      return null;
    }
    if (!trimmedEmail || trimmedEmail.length > 120 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) {
      setFormError('Please enter a valid email address. Sign in with it later to see your orders on any device.');
      return null;
    }

    setFormError(null);

    // Save for convenience on this device
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('dainty_customer_name', trimmedName);
        localStorage.setItem('dainty_customer_phone', trimmedPhone);
        localStorage.setItem('dainty_customer_location', trimmedLoc);
        localStorage.setItem('dainty_customer_email', trimmedEmail);
      } catch (e) {
        // ignore storage errors
      }
    }

    return {
      name: trimmedName,
      phone: trimmedPhone,
      location: trimmedLoc,
      address: trimmedLoc,
      email: trimmedEmail,
    };
  }

  async function handleProceedToPayment() {
    const cust = validateInfo();
    if (!cust) return;

    setIsSubmitting(true);
    try {
      if (onSaveOrderInfo) {
        await onSaveOrderInfo(cust);
      }
    } catch (e) {
      console.warn('Could not save order info:', e);
    } finally {
      setIsSubmitting(false);
    }

    setStep('bank');
  }

  async function handleSendToWhatsApp() {
    const cust = validateInfo();
    if (!cust) return;

    setIsSubmitting(true);
    try {
      if (onSaveOrderInfo) {
        await onSaveOrderInfo(cust);
      }
    } catch (e) {
      console.warn('Could not save order info:', e);
    } finally {
      setIsSubmitting(false);
    }

    if (onSendWhatsApp) {
      onSendWhatsApp(cust);
    }
  }

  async function handleMadePayment() {
    setPaid({ orderId, amount, totalPieces });
    setIsSubmitting(true);
    try {
      const trimmedName = name.trim() || initialCustomer?.name || 'Customer';
      const trimmedPhone = phone.trim() || initialCustomer?.phone || '';
      const trimmedLoc = location.trim() || initialCustomer?.location || initialCustomer?.address || '';

      const cust: CustomerInfo = {
        name: trimmedName,
        phone: trimmedPhone,
        location: trimmedLoc,
        address: trimmedLoc,
        email: email.trim().toLowerCase() || initialCustomer?.email || '',
      };

      const updateData = {
        status: 'awaiting_confirmation',
        customer_name: trimmedName,
        customer_phone: trimmedPhone,
        customer_address: trimmedLoc,
      };

      try {
        await submitOrderPayment(orderId, { name: updateData.customer_name, phone: updateData.customer_phone, address: updateData.customer_address });
      } catch (err) {
        console.warn('Supabase update notice:', err);
      }

      try {
        const stored = localStorage.getItem(`dainty_order_${orderId}`);
        if (stored) {
          const parsed = JSON.parse(stored);
          localStorage.setItem(
            `dainty_order_${orderId}`,
            JSON.stringify({ ...parsed, ...updateData })
          );
        }
      } catch (e) {
        console.warn('LocalStorage update notice:', e);
      }

      if (onPaymentSubmitted) {
        await onPaymentSubmitted(orderId, cust, receiptUrl);
      }
    } catch (err) {
      console.warn('Payment submit notice:', err);
    } finally {
      setIsSubmitting(false);
      setStep('thankyou');
    }
  }

  async function handleReceiptFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    setIsUploadingReceipt(true);
    setReceiptError(null);

    const res = await uploadAndSavePaymentReceipt(file, orderId);
    setIsUploadingReceipt(false);

    if (res.success && res.url) {
      setReceiptUrl(res.url);
      setReceiptUploadSuccess(true);
    } else {
      setReceiptError(res.error || 'Failed to upload receipt. Please send via WhatsApp.');
    }
  }

  function handleCopyAccount() {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(BANK_DETAILS.accountNumber);
      setCopiedAcc(true);
      setTimeout(() => setCopiedAcc(false), 2500);
    }
  }

  function handleCopyReference() {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(orderId);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 2500);
    }
  }

  const receiptWhatsAppUrl = cleanStoreWhatsApp
    ? `https://wa.me/${cleanStoreWhatsApp}?text=${encodeURIComponent(
        `Hello Dainty Import, I have made payment of ₦${amount.toLocaleString()} for Order #${orderId} (${name || 'Customer'}). Here is my payment receipt:`
      )}`
    : `https://wa.me/?text=${encodeURIComponent(
        `Hello Dainty Import, I have made payment of ₦${amount.toLocaleString()} for Order #${orderId} (${name || 'Customer'}). Here is my payment receipt:`
      )}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-xs animate-in fade-in"
      onClick={onClose}
    >
      <div
        className="relative flex flex-col w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl overflow-hidden max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200 bg-stone-50 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#fa9d26] text-white">
              <CreditCard className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-stone-900">
                {step === 'info' && 'Checkout & Customer Information'}
                {step === 'bank' && 'Make Payment by Bank Transfer'}
                {step === 'thankyou' && 'Order Submitted • Awaiting Confirmation'}
              </h2>
              <span className="text-[11px] font-mono font-bold text-stone-500">
                Order Ref: #{orderId}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-200 hover:text-stone-700 transition"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {/* Order Summary Strip */}
          <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3 flex items-center justify-between text-xs">
            <div>
              <span className="text-stone-500 block text-[11px]">Total Items ({totalPieces} pcs):</span>
              <span className="font-extrabold text-base text-stone-900">
                ₦{amount.toLocaleString()}
              </span>
            </div>
            <div className="text-right">
              <span className="text-stone-500 block text-[11px]">Shipping ({shippingMethod.toUpperCase()} Cargo):</span>
              <span className="font-semibold text-stone-700">
                {shippingTimeline || (shippingMethod === 'sea' ? 'Within 3 months' : 'Within 3 weeks')}
              </span>
            </div>
          </div>

          {/* STEP 1: CUSTOMER INFO (Name, Phone, Location) */}
          {step === 'info' && (
            <div className="space-y-4">
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1 flex items-center gap-1">
                    <User className="h-3.5 w-3.5 text-[#fa9d26]" />
                    <span>Full Name</span>
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="Enter your full name"
                    className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-stone-900 focus:border-[#fa9d26] focus:outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1 flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5 text-[#fa9d26]" />
                    <span>Phone / WhatsApp Number</span>
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="e.g. 08012345678"
                    className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-stone-900 focus:border-[#fa9d26] focus:outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1 flex items-center gap-1">
                    <Mail className="h-3.5 w-3.5 text-[#fa9d26]" />
                    <span>Email Address</span>
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="e.g. you@example.com"
                    autoComplete="email"
                    inputMode="email"
                    className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-stone-900 focus:border-[#fa9d26] focus:outline-hidden"
                  />
                  <p className="text-[10px] text-stone-400 mt-1">
                    Sign in with this email in My Account to see your orders on any device.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1 flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-[#fa9d26]" />
                    <span>Your Location (City, State)</span>
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => {
                      setLocation(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="e.g. Ikeja, Lagos or Wuse 2, Abuja"
                    className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-stone-900 focus:border-[#fa9d26] focus:outline-hidden"
                  />
                  <p className="text-[10px] text-stone-400 mt-1">
                    We use your location to calculate exact domestic delivery once goods arrive in Nigeria.
                  </p>
                </div>
              </div>

              {formError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs font-semibold text-red-700">
                  {formError}
                </div>
              )}

              {/* Action Buttons */}
              <div className="pt-2 space-y-2.5">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleProceedToPayment}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#fa9d26] hover:bg-[#e68c1d] py-3.5 text-xs sm:text-sm font-bold text-white shadow-md transition active:scale-98 disabled:opacity-50"
                >
                  <CreditCard className="h-4 w-4" />
                  Make Payment
                </button>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleSendToWhatsApp}
                  className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-[#25D366] hover:bg-[#20ba59] py-3.5 text-xs sm:text-sm font-bold text-white shadow-md transition active:scale-98 disabled:opacity-50"
                >
                  <WhatsAppIcon className="h-4 w-4 fill-white shrink-0" />
                  <span>Send your order to WhatsApp</span>
                </button>
              </div>

              <p className="text-center text-[11px] text-stone-500">
                Initial payment covers the buying price of the item. Estimated shipping fee is confirmed and paid separately when goods arrive in Nigeria.
              </p>
            </div>
          )}

          {/* STEP 2: BANK DETAILS & "I'VE MADE PAYMENT" */}
          {step === 'bank' && (
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-[#fa9d26]/40 bg-gradient-to-br from-amber-50/80 to-white p-4 sm:p-5 space-y-3.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-amber-200/60 pb-2.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#b86200]">
                    Direct Bank Transfer
                  </span>
                  <span className="rounded-full bg-[#fa9d26] px-2.5 py-0.5 text-[10px] font-bold text-white">
                    Personal Account
                  </span>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-stone-500">Bank Name:</span>
                    <span className="font-bold text-stone-900 text-sm">{BANK_DETAILS.bankName}</span>
                  </div>

                  <div className="rounded-xl border border-stone-200 bg-white p-3 flex items-center justify-between shadow-2xs">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
                        Account Number
                      </span>
                      <span className="font-mono text-lg font-black tracking-wider text-stone-900">
                        {BANK_DETAILS.accountNumber}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyAccount}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-stone-800 transition active:scale-95"
                    >
                      {copiedAcc ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-stone-500">Account Name:</span>
                    <span className="font-bold text-stone-900">{BANK_DETAILS.accountName}</span>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-stone-500">Amount to Transfer:</span>
                    <span className="font-black text-base text-[#b86200]">
                      ₦{amount.toLocaleString()}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs border-t border-stone-100 pt-2">
                    <span className="text-stone-500">Payment Narration / Ref:</span>
                    <button
                      type="button"
                      onClick={handleCopyReference}
                      className="font-mono font-bold text-stone-800 hover:text-[#fa9d26] inline-flex items-center gap-1"
                      title="Click to copy"
                    >
                      <span>#{orderId}</span>
                      {copiedRef ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3 text-stone-400" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 text-[11px] text-stone-600 space-y-1">
                <div className="font-bold text-stone-800 flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#fa9d26]" />
                  <span>Payment Instructions:</span>
                </div>
                <p>
                  1. Transfer <strong>₦{amount.toLocaleString()}</strong> to the Moniepoint account above.
                </p>
                <p>
                  2. Use <strong>#{orderId}</strong> as your payment reference/narration.
                </p>
                <p>
                  3. Click <strong>&ldquo;I&apos;ve Made Payment&rdquo;</strong> below to submit your order for confirmation and tracking.
                </p>
              </div>

              <div className="pt-1 space-y-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleMadePayment}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 py-3.5 text-xs sm:text-sm font-bold text-white shadow-md transition active:scale-98 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  I&apos;ve Made Payment
                </button>

                <button
                  type="button"
                  onClick={() => setStep('info')}
                  className="w-full text-center py-2 text-xs font-semibold text-stone-500 hover:text-stone-800"
                >
                  ← Edit Customer Information
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: THANK YOU, RECEIPT OPTIONS & TRACKING */}
          {step === 'thankyou' && (
            <div className="py-2 text-center space-y-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                <CheckCircle2 className="h-8 w-8" />
              </div>

              <div className="space-y-1">
                <h3 className="text-lg font-black text-stone-900">
                  Thank you for your order!
                </h3>
                <p className="text-xs sm:text-sm text-stone-600 max-w-sm mx-auto leading-relaxed">
                  You will get a confirmation from us once payment has been confirmed.
                </p>
              </div>

              {/* Order summary mini-box */}
              <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-left text-xs space-y-1 max-w-sm mx-auto">
                <div className="flex justify-between">
                  <span className="text-stone-500">Order Reference:</span>
                  <span className="font-mono font-bold text-stone-900">#{orderId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-500">Customer:</span>
                  <span className="font-semibold text-stone-900">{name || 'Customer'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-500">Location:</span>
                  <span className="font-semibold text-stone-900">{location || 'Nigeria'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-500">Status:</span>
                  <span className="font-bold text-amber-700">Awaiting Payment Confirmation</span>
                </div>
              </div>

              {/* PAYMENT RECEIPT SECTION (Two Options: WhatsApp & Upload) */}
              <div className="rounded-2xl border-2 border-amber-300/80 bg-amber-50/70 p-4 text-left space-y-3 max-w-sm mx-auto shadow-xs">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                  <FileText className="h-4 w-4 text-[#fa9d26]" />
                  <span>Provide Payment Receipt (Choose either):</span>
                </div>
                <p className="text-[11px] text-amber-800 leading-snug">
                  To speed up confirmation, share your transfer receipt using either option below:
                </p>

                {/* Option A: Upload Receipt */}
                <div className="space-y-2">
                  <label className="flex w-full items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 py-3 px-3 text-xs font-bold text-stone-800 shadow-2xs cursor-pointer transition active:scale-98">
                    <Upload className="h-4 w-4 text-[#fa9d26]" />
                    <span>
                      {isUploadingReceipt
                        ? 'Uploading receipt...'
                        : receiptUploadSuccess
                        ? 'Change Uploaded Receipt'
                        : 'Upload Payment Receipt'}
                    </span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={handleReceiptFileSelected}
                      disabled={isUploadingReceipt}
                      className="hidden"
                    />
                  </label>

                  {receiptUploadSuccess && (
                    <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2 text-center text-xs font-bold text-emerald-800 flex items-center justify-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      <span>Receipt uploaded successfully! Dainty will confirm it shortly.</span>
                    </div>
                  )}

                  {receiptError && (
                    <div className="rounded-lg bg-red-50 border border-red-200 p-2 text-center text-xs text-red-700 font-semibold flex items-center justify-center gap-1.5">
                      <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
                      <span>{receiptError}</span>
                    </div>
                  )}
                </div>

                {/* Option B: Send to WhatsApp */}
                <div>
                  <a
                    href={receiptWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-[#25D366]/40 bg-[#25D366] hover:bg-[#20ba59] py-3 px-3 text-xs font-bold text-white shadow-2xs transition active:scale-98"
                  >
                    <WhatsAppIcon className="h-4 w-4 fill-white shrink-0" />
                    <span>Send Receipt on WhatsApp</span>
                  </a>
                </div>
              </div>

              {/* Track Order Action Button */}
              <div className="pt-2 space-y-2.5 max-w-sm mx-auto">
                <Link
                  href={`/track?id=${orderId}`}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-stone-900 hover:bg-stone-800 py-3.5 text-xs sm:text-sm font-bold text-white shadow-md transition active:scale-98"
                >
                  <Truck className="h-4 w-4 text-[#fa9d26]" />
                  <span>Track Order</span>
                </Link>

                <button
                  type="button"
                  onClick={onClose}
                  className="w-full text-center py-2 text-xs font-semibold text-stone-500 hover:text-stone-800"
                >
                  Continue Shopping
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
