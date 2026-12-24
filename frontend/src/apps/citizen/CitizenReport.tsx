import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Crosshair,
  Image as ImageIcon,
  Keyboard,
  Loader2,
  MapPin,
  Mic,
  PencilLine,
  PhoneCall,
  Radio,
  RotateCcw,
  Send,
  Square,
  Trash2,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "@/shared/api/client";
import { submitIncident, uploadIncidentPhoto } from "@/shared/api/incidents";
import type { EmergencyCategory, IncidentRecord } from "@/shared/api/types";
import { EmergencyIcon } from "@/shared/components/EmergencyIcon";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import { CameraCaptureModal } from "./components/CameraCaptureModal";
import { useCitizenContext } from "./CitizenContext";

const VALID_CATEGORIES: EmergencyCategory[] = ["medical", "fire", "road_accident"];
const ALLOWED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_PHOTO_BYTES = 3 * 1024 * 1024; // 3 MB

type SpeechLanguageCode = "en-IN" | "te-IN" | "hi-IN";

const SPEECH_LANGUAGES: { code: SpeechLanguageCode; label: string; nativeLabel: string }[] = [
  { code: "en-IN", label: "English", nativeLabel: "English" },
  { code: "te-IN", label: "Telugu", nativeLabel: "తెలుగు" },
  { code: "hi-IN", label: "Hindi", nativeLabel: "हिन्दी" },
];

interface BrowserSpeechResultAlternative {
  transcript: string;
}

interface BrowserSpeechResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechResultAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function joinTranscriptParts(base: string, addition: string): string {
  const cleanBase = base.trimEnd();
  const cleanAdd = addition.trim();
  if (!cleanBase) return cleanAdd.slice(0, 2000);
  if (!cleanAdd) return cleanBase.slice(0, 2000);
  return `${cleanBase} ${cleanAdd}`.slice(0, 2000);
}

function parseInitialCategory(raw: string | null): EmergencyCategory {
  if (raw && VALID_CATEGORIES.includes(raw as EmergencyCategory)) {
    return raw as EmergencyCategory;
  }
  return "medical";
}

export function CitizenReport() {
  const [searchParams] = useSearchParams();
  const { geo } = useCitizenContext();

  const [step, setStep] = useState<1 | 2 | 3>(searchParams.get("type") ? 2 : 1);
  const [category, setCategory] = useState<EmergencyCategory>(
    parseInitialCategory(searchParams.get("type")),
  );
  const [description, setDescription] = useState("");
  const [inputMode, setInputMode] = useState<"type" | "speak">("type");
  const [speechLang, setSpeechLang] = useState<SpeechLanguageCode>("en-IN");
  const [isListening, setIsListening] = useState(false);
  const [hasRecordedTake, setHasRecordedTake] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const descriptionInputRef = useRef<HTMLTextAreaElement | null>(null);
  const baseTextRef = useRef("");
  const finalTranscriptRef = useRef("");
  const manualEditSinceTakeRef = useRef(false);
  const isMountedRef = useRef(true);
  const speechSupported = Boolean(getSpeechRecognitionConstructor());
  const [locationText, setLocationText] = useState("");
  const [contact, setContact] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoConfirmed, setPhotoConfirmed] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [storageNote, setStorageNote] = useState<string | null>(null);
  const [storageBackend, setStorageBackend] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitPhase, setSubmitPhase] = useState<"idle" | "incident" | "photo">("idle");
  const [createdIncident, setCreatedIncident] = useState<IncidentRecord | null>(null);
  const [photoUploadStatus, setPhotoUploadStatus] = useState<
    "none" | "uploaded" | "failed"
  >("none");
  const [apiError, setApiError] = useState<{ status: number; message: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  const selectedMeta =
    EMERGENCY_DOMAINS.find((d) => d.id === category) ?? EMERGENCY_DOMAINS[0];

  const handlePhotoChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setPhotoError(null);
    if (!file) {
      setPhotoFile(null);
      return;
    }
    if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
      setPhotoError("Only JPEG, PNG, or WebP photos are supported.");
      setPhotoFile(null);
      event.target.value = "";
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setPhotoError("Photo must be 3 MB or smaller.");
      setPhotoFile(null);
      event.target.value = "";
      return;
    }
    setPhotoFile(file);
    setPhotoConfirmed(false);
  };

  const handleUseCameraPhoto = (file: File) => {
    setPhotoError(null);
    if (file.size > MAX_PHOTO_BYTES) {
      setPhotoError("Captured photo exceeded 3 MB. Please retake.");
      setCameraOpen(false);
      return;
    }
    setPhotoFile(file);
    setPhotoConfirmed(true);
    setCameraOpen(false);
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (recognitionRef.current) {
        recognitionRef.current.onstart = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore teardown errors if recognition already stopped.
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (step !== 2 && recognitionRef.current) {
      recognitionRef.current.onend = null;
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors if already ended.
      }
      recognitionRef.current = null;
      setIsListening(false);
      setInterimTranscript("");
    }
  }, [step]);

  const stopSpeechRecognition = () => {
    const active = recognitionRef.current;
    if (!active) {
      setIsListening(false);
      setInterimTranscript("");
      return;
    }
    try {
      active.stop();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setInterimTranscript("");
    }
  };

  const startSpeechRecognition = (seedText: string, langOverride?: SpeechLanguageCode) => {
    const RecognitionCtor = getSpeechRecognitionConstructor();
    if (!RecognitionCtor) {
      setSpeechError(
        "Voice-to-text is not supported in this browser. Please use Chrome, Edge, or Safari, or switch to Type.",
      );
      return;
    }

    if (recognitionRef.current) {
      recognitionRef.current.onstart = null;
      recognitionRef.current.onresult = null;
      recognitionRef.current.onerror = null;
      recognitionRef.current.onend = null;
      try {
        recognitionRef.current.abort();
      } catch {
        // Ignore abort errors on previous instance.
      }
      recognitionRef.current = null;
    }

    setSpeechError(null);
    setSpeechNotice(null);
    setValidationError(null);
    baseTextRef.current = seedText;
    finalTranscriptRef.current = "";
    manualEditSinceTakeRef.current = false;
    setInterimTranscript("");

    const activeLang = langOverride ?? speechLang;
    const recognition = new RecognitionCtor();
    recognition.lang = activeLang;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognitionRef.current = recognition;

    recognition.onstart = () => {
      if (!isMountedRef.current) return;
      setIsListening(true);
      setSpeechError(null);
      setSpeechNotice(null);
    };

    recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
      if (!isMountedRef.current) return;
      let finalized = "";
      let interim = "";

      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        const piece = result[0]?.transcript ?? "";
        if (result.isFinal) {
          finalized = joinTranscriptParts(finalized, piece);
        } else {
          interim = joinTranscriptParts(interim, piece);
        }
      }

      finalTranscriptRef.current = finalized;
      setInterimTranscript(interim);
      const combined = joinTranscriptParts(
        baseTextRef.current,
        joinTranscriptParts(finalized, interim),
      );
      setDescription(combined);
      setHasRecordedTake(true);
      setValidationError(null);
    };

    recognition.onerror = (event: BrowserSpeechRecognitionErrorEvent) => {
      if (!isMountedRef.current) return;
      if (event.error === "aborted") {
        return;
      }
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setSpeechError(
          "Microphone permission was denied. Allow microphone access in your browser settings or switch to Type.",
        );
      } else if (event.error === "audio-capture") {
        setSpeechError(
          "No microphone was detected. Connect a microphone or switch to Type.",
        );
      } else if (event.error === "no-speech") {
        setSpeechNotice("No speech detected yet. Try speaking clearly closer to the mic.");
      } else if (event.error === "network") {
        setSpeechError(
          "Speech recognition network error. Check your connection or switch to Type.",
        );
      } else {
        setSpeechError(
          `Voice recognition could not continue (${event.error}). Your text is preserved — you can retry or type.`,
        );
      }
    };

    recognition.onend = () => {
      if (!isMountedRef.current) return;
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      setIsListening(false);
      setInterimTranscript("");
    };

    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setSpeechError(
        "Could not start the microphone. Check permissions and try again, or switch to Type.",
      );
    }
  };

  const handleSelectInputMode = (nextMode: "type" | "speak") => {
    if (nextMode === "type") {
      if (isListening) stopSpeechRecognition();
      setInputMode("type");
      setSpeechNotice(null);
      window.setTimeout(() => {
        descriptionInputRef.current?.focus();
      }, 0);
      return;
    }
    setInputMode("speak");
    setSpeechError(null);
    setSpeechNotice(null);
  };

  const handleSelectSpeechLanguage = (nextLang: SpeechLanguageCode) => {
    setSpeechLang(nextLang);
    setSpeechError(null);
    if (isListening) {
      startSpeechRecognition(description, nextLang);
    }
  };

  const handleRecordAgain = () => {
    const seed = manualEditSinceTakeRef.current ? description : baseTextRef.current;
    setDescription(seed);
    startSpeechRecognition(seed);
  };

  const handleEditDescription = () => {
    if (isListening) stopSpeechRecognition();
    setInputMode("type");
    window.setTimeout(() => {
      const el = descriptionInputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, 0);
  };

  const handleProceedToReview = () => {
    if (isListening) stopSpeechRecognition();
    const trimmed = description.trim();
    if (trimmed.length < 5) {
      setValidationError("Please enter at least 5 characters describing the emergency.");
      return;
    }
    if (trimmed.length > 2000) {
      setValidationError("Description must be 2,000 characters or fewer.");
      return;
    }
    if (locationText.trim().length > 300) {
      setValidationError("Landmark / address must be 300 characters or fewer.");
      return;
    }
    if (contact.trim().length > 120) {
      setValidationError("Callback contact must be 120 characters or fewer.");
      return;
    }
    setValidationError(null);
    setStep(3);
  };

  const formattedSummary = [
    `CareCall Emergency Report (${selectedMeta.label})`,
    createdIncident ? `Incident ID: ${createdIncident.id}` : "Status: Draft",
    `Description: ${description.trim() || "(not provided)"}`,
    `Location text: ${locationText.trim() || "(not provided)"}`,
    geo.coords
      ? `GPS: ${geo.coords.latitude.toFixed(5)}, ${geo.coords.longitude.toFixed(5)} (±${geo.coords.accuracyMeters}m)`
      : "GPS: Not attached",
    contact.trim() ? `Callback: ${contact.trim()}` : "Callback: Not provided",
    photoFile ? `Photo: ${photoFile.name}` : "Photo: None",
  ].join("\n");

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(formattedSummary);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleResetForm = () => {
    if (isListening) stopSpeechRecognition();
    setCreatedIncident(null);
    setPhotoUploadStatus("none");
    setApiError(null);
    setValidationError(null);
    setDescription("");
    setInputMode("type");
    setHasRecordedTake(false);
    setInterimTranscript("");
    setSpeechError(null);
    setSpeechNotice(null);
    baseTextRef.current = "";
    finalTranscriptRef.current = "";
    manualEditSinceTakeRef.current = false;
    setLocationText("");
    setContact("");
    setPhotoFile(null);
    setPhotoError(null);
    setPhotoConfirmed(false);
    setUploadProgress(0);
    setStorageNote(null);
    setStorageBackend(null);
    setStep(1);
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    setSubmitPhase("incident");
    setUploadProgress(0);
    setStorageNote(null);
    setStorageBackend(null);
    setApiError(null);
    setPhotoUploadStatus("none");

    try {
      const response = await submitIncident({
        category,
        description: description.trim(),
        location_text: locationText.trim() || undefined,
        latitude: geo.coords?.latitude,
        longitude: geo.coords?.longitude,
        caller_contact: contact.trim() || undefined,
      });

      const saved = response.data;
      setCreatedIncident(saved);

      if (photoFile) {
        setSubmitPhase("photo");
        try {
          const uploadRes = await uploadIncidentPhoto(saved.id, photoFile, (pct) => {
            setUploadProgress(pct);
          });
          setPhotoUploadStatus("uploaded");
          setStorageBackend(uploadRes.data.storage_backend);
          setStorageNote(uploadRes.data.storage_note);
          setCreatedIncident({ ...saved, has_photo: true });
        } catch (photoErr) {
          setPhotoUploadStatus("failed");
          setApiError({
            status: photoErr instanceof ApiError ? photoErr.status : 0,
            message:
              photoErr instanceof ApiError
                ? `Incident was saved, but photo upload failed: ${photoErr.detail}`
                : "Incident was saved, but the optional photo failed to upload.",
          });
        }
      }
    } catch (err) {
      setCreatedIncident(null);
      if (err instanceof ApiError) {
        setApiError({ status: err.status, message: err.detail });
      } else {
        setApiError({
          status: 0,
          message: "Unable to reach the CareCall API. Please retry or dial 112.",
        });
      }
    } finally {
      setSubmitting(false);
      setSubmitPhase("idle");
    }
  };

  // Real persisted success view (NO fake dispatch confirmation!)
  if (createdIncident) {
    return (
      <div className="space-y-4">
        <div className="rounded-3xl border border-emerald-500/40 bg-emerald-500/10 p-5 space-y-3">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-400" aria-hidden="true" />
            <div>
              <h1 className="text-base font-semibold text-ash-100">
                Report Saved to CareCall Database
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-ash-200">
                Persisted in PostgreSQL with status{" "}
                <span className="font-mono font-semibold text-emerald-300">
                  {createdIncident.status}
                </span>
                . Your report is now visible in the Desktop Coordination Dashboard.
              </p>
            </div>
          </div>

          <dl className="space-y-2 rounded-2xl border border-emerald-500/25 bg-charcoal-950/70 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ash-400">Incident ID</dt>
              <dd className="truncate font-mono text-[11px] text-ash-100">
                {createdIncident.id}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ash-400">Category</dt>
              <dd className={selectedMeta.accentText}>{selectedMeta.label}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ash-400">Saved At</dt>
              <dd className="font-mono text-[11px] text-ash-200">
                {new Date(createdIncident.created_at).toLocaleString()}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ash-400">Optional Photo</dt>
              <dd className="font-mono text-[11px] text-ash-200">
                {photoUploadStatus === "uploaded"
                  ? storageBackend === "supabase_storage"
                    ? "supabase_storage"
                    : "postgresql_fallback"
                  : photoUploadStatus === "failed"
                    ? "upload_failed"
                    : "none"}
              </dd>
            </div>
          </dl>
          {storageNote && (
            <p className="rounded-xl border border-charcoal-750 bg-charcoal-950/70 px-3 py-2 text-[11px] leading-relaxed text-ash-300">
              {storageNote}
            </p>
          )}
        </div>

        {/* Honest non-dispatch warning */}
        <div className="rounded-2xl border border-ember-500/40 bg-ember-500/10 p-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ember-400" aria-hidden="true" />
            <p className="text-xs leading-relaxed text-ash-200">
              <strong className="text-ash-100">No emergency unit has been dispatched.</strong>{" "}
              External dispatch gateway is not connected in this build. If anyone is in
              immediate danger, call local emergency services directly.
            </p>
          </div>
        </div>

        {apiError && (
          <div
            role="alert"
            className="rounded-2xl border border-coral-500/35 bg-coral-500/10 p-3.5 text-xs text-coral-200"
          >
            {apiError.message}
          </div>
        )}

        <div className="space-y-2.5">
          <Link
            to={`/citizen/incident?id=${encodeURIComponent(createdIncident.id)}`}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-500 to-coral-500 px-4 py-3 text-sm font-semibold text-ash-100 transition hover:brightness-110"
          >
            <Radio className="h-4 w-4" aria-hidden="true" />
            <span>Open Live Incident Room</span>
          </Link>
          <a
            href="tel:112"
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
          >
            <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Call Local Emergency (112)</span>
          </a>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCopySummary}
              className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-charcoal-700 bg-charcoal-900 px-3 py-2.5 text-xs font-medium text-ash-200 hover:bg-charcoal-850"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span className="text-emerald-300">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy Summary</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleResetForm}
              className="rounded-2xl border border-charcoal-700 bg-charcoal-900 px-3 py-2.5 text-xs font-medium text-ash-300 hover:bg-charcoal-850"
            >
              New Report
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & progress */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold text-ash-100">Report Emergency</h1>
            <p className="text-xs text-ash-400">
              Step {step} of 3 • Saved directly to PostgreSQL
            </p>
          </div>
          <Link
            to="/citizen/incident"
            className="text-xs font-medium text-violet-300 transition hover:text-violet-200"
          >
            Incident room
          </Link>
        </div>

        <div className="grid grid-cols-3 gap-1.5" aria-label="Reporting progress">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className={`h-1.5 rounded-full transition ${
                idx <= step
                  ? "bg-gradient-to-r from-coral-500 via-ember-500 to-violet-500"
                  : "bg-charcoal-800"
              }`}
            />
          ))}
        </div>
      </div>

      {/* Step 1: Category */}
      {step === 1 && (
        <section className="space-y-3" aria-label="Step 1: Choose emergency type">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ash-300">
            What type of emergency is happening?
          </h2>

          <div className="space-y-2.5">
            {EMERGENCY_DOMAINS.map((domain) => {
              const active = category === domain.id;
              return (
                <button
                  key={domain.id}
                  type="button"
                  onClick={() => setCategory(domain.id)}
                  className={`w-full rounded-2xl border p-4 text-left transition ${
                    active
                      ? `${domain.accentBorder} ${domain.accentBg}`
                      : "border-charcoal-750 bg-charcoal-900 hover:bg-charcoal-850"
                  }`}
                >
                  <div className="flex items-center gap-3.5">
                    <span
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${domain.accentBorder} ${domain.accentBg} ${domain.accentText}`}
                    >
                      <EmergencyIcon category={domain.id} className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-ash-100">
                          {domain.label}
                        </span>
                        {active && (
                          <Check className={`h-4 w-4 ${domain.accentText}`} aria-hidden="true" />
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-ash-400">{domain.description}</p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setStep(2)}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-coral-500 to-ember-500 px-4 py-3 text-sm font-semibold text-ash-100 transition hover:brightness-110"
          >
            <span>Continue to Details</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </section>
      )}

      {/* Step 2: Details, Location & Optional Photo */}
      {step === 2 && (
        <section className="space-y-4" aria-label="Step 2: Describe incident and location">
          <div
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${selectedMeta.accentBorder} ${selectedMeta.accentBg} ${selectedMeta.accentText}`}
          >
            <EmergencyIcon category={category} className="h-3.5 w-3.5" />
            <span>{selectedMeta.label}</span>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="report-description" className="block text-xs font-medium text-ash-200">
                What happened? <span className="text-coral-400">*</span>
              </label>

              <div
                role="tablist"
                aria-label="Description input mode"
                className="inline-flex rounded-xl border border-charcoal-700 bg-charcoal-950 p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={inputMode === "type"}
                  onClick={() => handleSelectInputMode("type")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    inputMode === "type"
                      ? "bg-charcoal-800 text-ash-100 shadow-sm"
                      : "text-ash-400 hover:text-ash-200"
                  }`}
                >
                  <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Type</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inputMode === "speak"}
                  onClick={() => handleSelectInputMode("speak")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    inputMode === "speak"
                      ? "bg-coral-500/20 text-coral-200"
                      : "text-ash-400 hover:text-ash-200"
                  }`}
                >
                  <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Speak</span>
                </button>
              </div>
            </div>

            {inputMode === "speak" && (
              <div className="space-y-2.5 rounded-2xl border border-charcoal-750 bg-charcoal-900 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5" aria-label="Speech language">
                    {SPEECH_LANGUAGES.map((lang) => {
                      const active = speechLang === lang.code;
                      return (
                        <button
                          key={lang.code}
                          type="button"
                          onClick={() => handleSelectSpeechLanguage(lang.code)}
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                            active
                              ? "border-violet-500/50 bg-violet-500/20 text-violet-200"
                              : "border-charcoal-700 bg-charcoal-950 text-ash-400 hover:text-ash-200"
                          }`}
                        >
                          {lang.label === lang.nativeLabel
                            ? lang.label
                            : `${lang.label} · ${lang.nativeLabel}`}
                        </button>
                      );
                    })}
                  </div>

                  {isListening && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-coral-500/40 bg-coral-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-coral-200">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-coral-400" />
                      Listening…
                    </span>
                  )}
                </div>

                {!speechSupported ? (
                  <p
                    role="alert"
                    className="rounded-xl border border-ember-500/35 bg-ember-500/10 px-3 py-2 text-[11px] leading-relaxed text-ember-200"
                  >
                    Voice-to-text is not supported in this browser. Use Chrome, Edge, or Safari,
                    or switch to Type below.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {!isListening ? (
                      <button
                        type="button"
                        onClick={() => startSpeechRecognition(description)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-coral-500/45 bg-coral-500/15 px-3 py-2 text-xs font-semibold text-coral-100 transition hover:bg-coral-500/25"
                      >
                        <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{description.trim() ? "Start / Add Voice" : "Start Speaking"}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={stopSpeechRecognition}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-coral-500/60 bg-coral-500/25 px-3 py-2 text-xs font-semibold text-ash-100 transition hover:bg-coral-500/35"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                        <span>Stop</span>
                      </button>
                    )}

                    {hasRecordedTake && !isListening && (
                      <button
                        type="button"
                        onClick={handleRecordAgain}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-charcoal-700 bg-charcoal-850 px-3 py-2 text-xs font-medium text-ash-200 transition hover:bg-charcoal-800"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Record Again</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleEditDescription}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-charcoal-700 bg-charcoal-850 px-3 py-2 text-xs font-medium text-ash-200 transition hover:bg-charcoal-800"
                    >
                      <PencilLine className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                  </div>
                )}

                {isListening && interimTranscript && (
                  <p className="text-[11px] text-violet-200">
                    Transcribing live: <span className="italic">{interimTranscript}</span>
                  </p>
                )}

                {speechNotice && !speechError && (
                  <p className="text-[11px] text-ember-300">{speechNotice}</p>
                )}

                {speechError && (
                  <p role="alert" className="text-[11px] text-coral-300">
                    {speechError}
                  </p>
                )}

                <p className="text-[10px] text-ash-500">
                  Browser microphone permission required. Speech transcribes directly into the
                  box below and never auto-submits your report.
                </p>
              </div>
            )}

            <textarea
              ref={descriptionInputRef}
              id="report-description"
              rows={4}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                if (hasRecordedTake) manualEditSinceTakeRef.current = true;
                if (validationError) setValidationError(null);
              }}
              placeholder={
                inputMode === "speak"
                  ? "Your spoken words appear here live. You can edit anytime..."
                  : "Describe injuries, visible hazards, number of people affected, or immediate risks..."
              }
              className={`w-full rounded-2xl border bg-charcoal-900 px-3.5 py-3 text-sm text-ash-100 placeholder:text-ash-500 focus:border-violet-500 ${
                isListening ? "border-coral-500/60" : "border-charcoal-700"
              }`}
            />
            <p className="text-[11px] text-ash-500">
              Minimum 5 characters ({description.trim().length}/2000).
            </p>
          </div>

          <div className="space-y-2 rounded-2xl border border-charcoal-750 bg-charcoal-900 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-ash-200">
                <MapPin className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>GPS Coordinates (optional)</span>
              </span>
              <button
                type="button"
                onClick={() =>
                  geo.status === "active" ? geo.clearLocation() : geo.requestLocation()
                }
                className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/20"
              >
                {geo.status === "active"
                  ? "Remove GPS"
                  : geo.status === "requesting"
                    ? "Locating…"
                    : "Use my GPS"}
              </button>
            </div>

            {geo.coords ? (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 font-mono text-[11px] text-emerald-300">
                <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {geo.coords.latitude.toFixed(5)}, {geo.coords.longitude.toFixed(5)} (±
                  {geo.coords.accuracyMeters}m)
                </span>
              </div>
            ) : (
              <p className="text-[11px] text-ash-400">
                No GPS attached yet. Browser permission is required for real coordinates.
              </p>
            )}
            {geo.error && <p className="text-[11px] text-ember-300">{geo.error}</p>}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="report-location" className="block text-xs font-medium text-ash-200">
              Street address or landmark
            </label>
            <input
              id="report-location"
              type="text"
              value={locationText}
              onChange={(e) => setLocationText(e.target.value)}
              placeholder="e.g., Main St & 4th Ave, near north overpass"
              className="w-full rounded-xl border border-charcoal-700 bg-charcoal-900 px-3.5 py-2.5 text-sm text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="report-contact" className="block text-xs font-medium text-ash-200">
              Callback number (optional)
            </label>
            <input
              id="report-contact"
              type="tel"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="Optional phone number for coordinators"
              className="w-full rounded-xl border border-charcoal-700 bg-charcoal-900 px-3.5 py-2.5 text-sm text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
            />
          </div>

          {/* Scene Photo: Live Camera Capture + Choose from Gallery */}
          <div className="space-y-2.5 rounded-2xl border border-charcoal-750 bg-charcoal-900 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-ash-200">
                <Camera className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
                <span>Scene Photo (optional)</span>
              </span>
              {photoFile && photoConfirmed && (
                <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[9px] uppercase text-emerald-300">
                  Attached
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCameraOpen(true)}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-coral-500/40 bg-coral-500/15 px-3 py-2.5 text-xs font-semibold text-coral-200 transition hover:bg-coral-500/25"
              >
                <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Capture at Scene</span>
              </button>

              <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-500/15 px-3 py-2.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/25">
                <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Choose from Gallery</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handlePhotoChange}
                  className="sr-only"
                />
              </label>
            </div>

            {photoPreview ? (
              <div className="space-y-2">
                <div className="overflow-hidden rounded-xl border border-charcoal-750 bg-charcoal-950">
                  <img
                    src={photoPreview}
                    alt="Selected incident preview"
                    className="max-h-44 w-full object-cover"
                  />
                  <div className="flex items-center justify-between px-3 py-1.5 font-mono text-[10px] text-ash-400">
                    <span className="truncate">{photoFile?.name}</span>
                    <span>{photoFile ? `${Math.round(photoFile.size / 1024)} KB` : ""}</span>
                  </div>
                </div>
                <p className="text-[10px] text-ash-400">
                  {photoConfirmed
                    ? "Ready in draft — uploads automatically when you submit on Step 3."
                    : "Tap Use Photo to confirm attachment before continuing."}
                </p>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setCameraOpen(true)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-charcoal-700 bg-charcoal-850 px-2.5 py-2 text-[11px] font-medium text-ash-200 hover:bg-charcoal-800"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Retake</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPhotoFile(null);
                      setPhotoError(null);
                      setPhotoConfirmed(false);
                    }}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-coral-500/35 bg-coral-500/10 px-2.5 py-2 text-[11px] font-medium text-coral-300 hover:bg-coral-500/20"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPhotoConfirmed(true)}
                    className={`inline-flex items-center justify-center gap-1 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition ${
                      photoConfirmed
                        ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
                        : "border-emerald-500/40 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30"
                    }`}
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>{photoConfirmed ? "Ready" : "Use Photo"}</span>
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-ash-500">
                Optional • JPEG, PNG, or WebP up to 3 MB. Reporting without a photo is allowed.
              </p>
            )}

            {photoError && (
              <p role="alert" className="text-[11px] text-coral-300">
                {photoError}
              </p>
            )}
          </div>

          {validationError && (
            <p
              role="alert"
              className="rounded-xl border border-coral-500/35 bg-coral-500/10 px-3 py-2 text-xs text-coral-200"
            >
              {validationError}
            </p>
          )}

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-charcoal-700 bg-charcoal-900 px-4 py-3 text-sm font-medium text-ash-300 transition hover:bg-charcoal-850"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back</span>
            </button>
            <button
              type="button"
              onClick={handleProceedToReview}
              className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-500 to-coral-500 px-4 py-3 text-sm font-semibold text-ash-100 transition hover:brightness-110"
            >
              <span>Review Report</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      {/* Step 3: Review & Real PostgreSQL Submit */}
      {step === 3 && (
        <section className="space-y-4" aria-label="Step 3: Review and send report">
          <div className="space-y-3 rounded-2xl border border-charcoal-750 bg-charcoal-900 p-4">
            <div className="flex items-center justify-between">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${selectedMeta.accentBorder} ${selectedMeta.accentBg} ${selectedMeta.accentText}`}
              >
                <EmergencyIcon category={category} className="h-3.5 w-3.5" />
                <span>{selectedMeta.label}</span>
              </span>
              <button
                type="button"
                onClick={handleCopySummary}
                className="inline-flex items-center gap-1 rounded-lg border border-charcoal-700 bg-charcoal-850 px-2.5 py-1 text-[11px] font-medium text-ash-300 transition hover:text-ash-100"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                    <span className="text-emerald-300">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    <span>Copy summary</span>
                  </>
                )}
              </button>
            </div>

            <dl className="space-y-2.5 text-xs">
              <div>
                <dt className="text-ash-500">Description</dt>
                <dd className="mt-0.5 whitespace-pre-wrap text-ash-100">
                  {description.trim()}
                </dd>
              </div>
              <div className="border-t border-charcoal-800 pt-2">
                <dt className="text-ash-500">Landmark / Address</dt>
                <dd className="mt-0.5 text-ash-200">
                  {locationText.trim() || "Not provided"}
                </dd>
              </div>
              <div className="border-t border-charcoal-800 pt-2">
                <dt className="text-ash-500">Device GPS</dt>
                <dd className="mt-0.5 font-mono text-ash-200">
                  {geo.coords
                    ? `${geo.coords.latitude.toFixed(5)}, ${geo.coords.longitude.toFixed(5)} (±${geo.coords.accuracyMeters}m)`
                    : "Not attached"}
                </dd>
              </div>
              {contact.trim() && (
                <div className="border-t border-charcoal-800 pt-2">
                  <dt className="text-ash-500">Callback Contact</dt>
                  <dd className="mt-0.5 text-ash-200">{contact.trim()}</dd>
                </div>
              )}
              {photoPreview && (
                <div className="border-t border-charcoal-800 pt-2">
                  <dt className="mb-1.5 text-ash-500">Attached Photo</dt>
                  <dd className="overflow-hidden rounded-xl border border-charcoal-800">
                    <img
                      src={photoPreview}
                      alt="Attached incident photo review"
                      className="max-h-36 w-full object-cover"
                    />
                  </dd>
                </div>
              )}
            </dl>
          </div>

          {apiError && (
            <div
              role="alert"
              className="rounded-2xl border border-coral-500/40 bg-coral-500/10 p-4 text-xs leading-relaxed text-coral-200"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-coral-400" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-ash-100">
                    {apiError.status > 0
                      ? `Submission failed (HTTP ${apiError.status})`
                      : "Network Error"}
                  </div>
                  <p className="mt-0.5">{apiError.message}</p>
                </div>
              </div>
            </div>
          )}

          {submitting && submitPhase === "photo" && (
            <div className="space-y-1.5 rounded-2xl border border-violet-500/35 bg-violet-500/10 p-3.5">
              <div className="flex items-center justify-between text-xs text-violet-200">
                <span>Uploading photo…</span>
                <span className="font-mono">{uploadProgress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-charcoal-950">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-coral-500 via-ember-500 to-emerald-400 transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmit()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-coral-500 to-ember-500 px-4 py-3 text-sm font-semibold text-ash-100 transition hover:brightness-110 disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>
                    {submitPhase === "photo"
                      ? `Uploading photo (${uploadProgress}%)…`
                      : "Saving emergency report…"}
                  </span>
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>Submit Emergency Report</span>
                </>
              )}
            </button>

            <a
              href="tel:112"
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Direct Dial Emergency Services (112)</span>
            </a>

            <button
              type="button"
              disabled={submitting}
              onClick={() => setStep(2)}
              className="w-full rounded-2xl border border-charcoal-700 bg-charcoal-900 px-4 py-2.5 text-xs font-medium text-ash-300 transition hover:bg-charcoal-850 disabled:opacity-50"
            >
              Edit details
            </button>
          </div>
        </section>
      )}

      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onUsePhoto={handleUseCameraPhoto}
      />
    </div>
  );
}
