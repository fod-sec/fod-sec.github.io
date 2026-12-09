"use client";

import Image from "next/image";
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, orderBy, query,
  runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch,
} from "firebase/firestore";
import {
  onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword, signOut,
  type User,
} from "firebase/auth";
import {
  ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, ChevronDown, Download,
  CircleHelp, ClipboardList, DoorOpen, Edit3, FilePlus2, Flower2, KeyRound,
  LoaderCircle, LogOut, Mail, MapPin, Plus, Printer, RotateCw, Search, Trash2, Trophy, UsersRound,
  X,
} from "lucide-react";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { auth, db, type AttendeeRecord, type AttendeeSummary, type AttendanceDeclineRecord, type AttendanceDeclineSummary, type ContestCriterion, type ContestEntry, type DailyAttendanceRecord, type ProgramFlowItem, type ProgramRecord, type RoomAssignment, type RoomRecord } from "@/lib/firebase";

type View = "home" | "program" | "contest" | "rooms" | "programs" | "contest-entries" | "room-management";
type AttendanceFilter = "" | "billeting" | "non-billeting" | "declined";
type Role = "guest" | "admin" | null;
type DailyAttendanceValues = Pick<AttendeeFormValues,
  "firstName" | "middleName" | "lastName" | "suffix" | "gender" | "lgbtqia" | "designation" | "birthdate"
  | "indigenous" | "tribe" | "pwd" | "soloParent" | "office" | "contactNo" | "email"
>;
type DailyAttendanceConfirmation = DailyAttendanceValues & { programTitle: string; attendanceDate: string };
type AttendeeFormValues = {
  firstName: string; middleName: string; lastName: string; suffix: string;
  gender: "" | "Male" | "Female"; lgbtqia: "" | "Yes" | "No";
  designation: string; birthdate: string; indigenous: "" | "Yes" | "No"; tribe: string;
  pwd: "" | "Yes" | "No"; soloParent: "" | "Yes" | "No";
  office: string; province: string; municipality: string; barangay: string;
  contactNo: string; email: string; billeting: "" | "Yes" | "No";
  hasAllergy: "" | "Yes" | "No"; foodAllergy: string; includeInRoomAssignment: boolean;
};
type AttendeeNameSummary = Pick<AttendeeSummary, "name" | "firstName" | "lastName">;
type AttendeeEditValues = Pick<AttendeeRecord, "firstName" | "middleName" | "lastName" | "suffix" | "position" | "office">;
type AttendanceDeclineValues = Pick<AttendeeFormValues, "firstName" | "middleName" | "lastName" | "suffix">;
type CompletedProfileChoices = {
  gender: "Male" | "Female";
  lgbtqia: "Yes" | "No";
  indigenous: "Yes" | "No";
  pwd: "Yes" | "No";
  soloParent: "Yes" | "No";
};
type AttendanceSheetRow = {
  id: string;
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
  sheetName: string;
  sexAtBirth: "Male" | "Female";
  office: string;
  position: string;
  designation: string;
  contactNo: string;
  email: string;
  indigenous: "Yes" | "No" | "";
  tribe: string;
  pwd: "Yes" | "No" | "";
  soloParent: "Yes" | "No" | "";
  lgbtqia: "Yes" | "No" | "";
  birthdate: string;
};
type RafflePerson = { id: string; firstName: string; lastName: string; name: string };

const PASSCODE = "fod";
const EXPECTED_CONFIRMATIONS = 252;
const DUPLICATE_ATTENDANCE_ERROR = "duplicate-attendance";
const OTHER_OFFICE_OPTION = "__other__";
const VENUE_MAP_EMBED_URL = "https://maps.google.com/maps?q=8.954097682500121%2C125.52743472449696&z=16&t=k&output=embed";
const VENUE_DIRECTIONS_URL = "https://www.google.com/maps/dir/?api=1&destination=8.954097682500121%2C125.52743472449696";
const ACCESS_STORAGE_KEY = "fod-secretariat-access";
const suffixes = ["Jr.", "Sr.", "I", "II"];
const emptyDailyAttendance: DailyAttendanceValues = {
  firstName: "", middleName: "", lastName: "", suffix: "", gender: "", lgbtqia: "",
  designation: "", birthdate: "", indigenous: "", tribe: "", pwd: "", soloParent: "",
  office: "", contactNo: "", email: "",
};
const officeOptions = [
  "AFD", "AMAD", "APCO ADN", "APCO ADS", "APCO PDI", "APCO SDN", "APCO SDS",
  "Banner Corn Program", "Banner HVCDP", "Banner Livestock Program", "Banner NUPAP", "Banner OAP", "Banner Rice Program",
  "DRRM Unit", "Extension Unit", "FOD", "GAD Unit", "HALAL Unit", "ILD", "ORED", "PMED", "RAED", "RAFIS",
  "Research Division", "RSBSA Unit", "Special Project - 4K", "Special Project - AMIA", "Special Project - DAP",
  "Special Project - F2C2", "Special Project - SAAD",
];
const emptyAttendee: AttendeeFormValues = {
  firstName: "", middleName: "", lastName: "", suffix: "", gender: "", lgbtqia: "",
  designation: "", birthdate: "", indigenous: "", tribe: "",
  pwd: "", soloParent: "",
  province: "", municipality: "", barangay: "", office: "",
  contactNo: "", email: "", billeting: "", hasAllergy: "", foodAllergy: "", includeInRoomAssignment: false,
};

function displayName(person: Pick<AttendeeFormValues, "firstName" | "middleName" | "lastName" | "suffix">) {
  return [person.firstName, person.middleName, person.lastName, person.suffix].filter(Boolean).join(" ");
}

function hasCompletedProfileChoices(values: Pick<AttendeeFormValues, keyof CompletedProfileChoices>): values is CompletedProfileChoices {
  return values.gender !== "" && values.lgbtqia !== "" && values.indigenous !== ""
    && values.pwd !== "" && values.soloParent !== "";
}

function normalizedNamePart(value: string) {
  return value.trim().normalize("NFKC").replace(/\s+/g, " ").toLocaleLowerCase("en");
}

function attendeeNameKey(firstName: string, lastName: string) {
  const first = normalizedNamePart(firstName);
  const last = normalizedNamePart(lastName);
  return first && last ? JSON.stringify([first, last]) : "";
}

type AttendeeNameIdentity = { firstName: string; lastName: string };

function summaryNameIdentity(summary: AttendeeNameSummary): AttendeeNameIdentity | null {
  const firstName = summary.firstName?.trim() ?? "";
  const lastName = summary.lastName?.trim() ?? "";
  if (firstName && lastName) return { firstName, lastName };

  const parts = normalizedNamePart(typeof summary.name === "string" ? summary.name : "").split(" ").filter(Boolean);
  const suffixes = new Set(["jr", "sr", "i", "ii", "iii", "iv"]);
  if (parts.length > 2 && suffixes.has(parts[parts.length - 1].replace(/\./g, ""))) parts.pop();
  if (parts.length < 2) return null;
  return { firstName: parts[0], lastName: parts[parts.length - 1] };
}

function attendeeNameIdentitiesMatch(left: AttendeeNameIdentity, right: AttendeeNameIdentity) {
  return normalizedNamePart(left.firstName) === normalizedNamePart(right.firstName)
    && normalizedNamePart(left.lastName) === normalizedNamePart(right.lastName);
}

function hasDuplicateAttendee(summaries: AttendeeNameSummary[], firstName: string, lastName: string) {
  const candidate = { firstName, lastName };
  return summaries.some((summary) => {
    const identity = summaryNameIdentity(summary);
    return identity !== null && attendeeNameIdentitiesMatch(candidate, identity);
  });
}

function createdAtMillis(value: unknown) {
  return (value as { toMillis?: () => number } | undefined)?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
}

function uniqueAttendeeSummaries(summaries: AttendeeSummary[]) {
  const ordered = [...summaries].sort((a, b) => createdAtMillis(a.createdAt) - createdAtMillis(b.createdAt) || a.id.localeCompare(b.id));
  const identities: AttendeeNameIdentity[] = [];
  return ordered.filter((summary) => {
    const identity = summaryNameIdentity(summary);
    if (!identity) return true;
    if (identities.some((existing) => attendeeNameIdentitiesMatch(existing, identity))) return false;
    identities.push(identity);
    return true;
  });
}

function uniqueAttendeeRecords<T extends Pick<AttendeeRecord, "id" | "firstName" | "lastName"> & { createdAt?: unknown }>(records: T[]) {
  const ordered = [...records].sort((a, b) => createdAtMillis(a.createdAt) - createdAtMillis(b.createdAt) || a.id.localeCompare(b.id));
  const identities = new Set<string>();
  return ordered.filter((record) => {
    const key = attendeeNameKey(record.firstName, record.lastName);
    if (!key || identities.has(key)) return false;
    identities.add(key);
    return true;
  });
}

function raffleSlicePath(cx: number, cy: number, radius: number, startAngle: number, endAngle: number) {
  if (endAngle - startAngle >= 359.999) return `M ${cx} ${cy} m 0 -${radius} a ${radius} ${radius} 0 1 1 0 ${radius * 2} a ${radius} ${radius} 0 1 1 0 -${radius * 2} Z`;
  const point = (angle: number) => {
    const radians = angle * Math.PI / 180;
    return { x: cx + radius * Math.cos(radians), y: cy + radius * Math.sin(radians) };
  };
  const start = point(startAngle);
  const end = point(endAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y} Z`;
}

async function attendeeDocumentId(programId: string, nameKey: string) {
  const input = new TextEncoder().encode(`${programId}|${nameKey}`);
  const digest = await crypto.subtle.digest("SHA-256", input);
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `attendee-${hash}`;
}

function attendanceSheetName(person: Pick<AttendeeFormValues, "firstName" | "middleName" | "lastName" | "suffix">) {
  const firstName = person.firstName.trim();
  const lastName = person.lastName.trim();
  const suffix = person.suffix.trim();
  const middleName = person.middleName.trim();
  const middleInitial = middleName ? `${middleName[0].toLocaleUpperCase("en")}.` : "";
  const mainName = lastName && firstName ? `${lastName}, ${firstName}` : [lastName, firstName].filter(Boolean).join(" ");
  return [mainName, middleInitial, suffix].filter(Boolean).join(" ");
}

function confirmationSheetRows(summaries: AttendeeSummary[], attendees: AttendeeRecord[]): AttendanceSheetRow[] {
  return uniqueAttendeeSummaries(summaries).map((summary) => {
    const identity = summaryNameIdentity(summary);
    const attendee = attendees.find((entry) => entry.id === summary.id || (identity !== null
      && attendeeNameIdentitiesMatch(identity, { firstName: entry.firstName, lastName: entry.lastName })));
    const firstName = attendee?.firstName || summary.firstName?.trim() || identity?.firstName || "";
    const lastName = attendee?.lastName || summary.lastName?.trim() || identity?.lastName || "";
    return {
      id: summary.id,
      firstName,
      middleName: attendee?.middleName ?? "",
      lastName,
      suffix: attendee?.suffix ?? "",
      sheetName: attendee ? attendanceSheetName(attendee) : summary.name,
      sexAtBirth: attendee?.sexAtBirth ?? summary.sexAtBirth,
      office: attendee?.office?.trim() || summary.office?.trim() || "",
      position: attendee?.position?.trim() || attendee?.designation?.trim() || summary.position?.trim() || "",
      designation: attendee?.designation?.trim() || attendee?.position?.trim() || summary.position?.trim() || "",
      contactNo: attendee?.contactNo ?? "",
      email: attendee?.email ?? "",
      indigenous: attendee?.indigenous ?? "",
      tribe: attendee?.tribe ?? "",
      pwd: attendee?.pwd ?? "",
      soloParent: attendee?.soloParent ?? "",
      lgbtqia: attendee?.lgbtqia ?? "",
      birthdate: attendee?.birthdate ?? "",
    };
  });
}

function actualAttendanceSheetRows(records: DailyAttendanceRecord[]): AttendanceSheetRow[] {
  return records.map((entry) => ({
    id: entry.id,
    firstName: entry.firstName,
    middleName: entry.middleName,
    lastName: entry.lastName,
    suffix: entry.suffix,
    sheetName: attendanceSheetName(entry),
    sexAtBirth: entry.sexAtBirth,
    office: entry.office,
    position: entry.designation,
    designation: entry.designation,
    contactNo: entry.contactNo,
    email: entry.email,
    indigenous: entry.indigenous,
    tribe: entry.tribe,
    pwd: entry.pwd,
    soloParent: entry.soloParent,
    lgbtqia: entry.lgbtqia,
    birthdate: entry.birthdate,
  }));
}

function attendanceAgeGroup(birthdate: string, referenceDate: string) {
  if (!isCalendarDate(birthdate) || !isCalendarDate(referenceDate)) return "";
  const [birthYear, birthMonth, birthDay] = birthdate.split("-").map(Number);
  const [referenceYear, referenceMonth, referenceDay] = referenceDate.split("-").map(Number);
  let age = referenceYear - birthYear;
  if (referenceMonth < birthMonth || (referenceMonth === birthMonth && referenceDay < birthDay)) age -= 1;
  if (age < 0) return "";
  if (age <= 30) return "youth";
  if (age <= 59) return "middle";
  return "senior";
}

function dateLabel(value: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }) {
  if (!value) return "Date to be announced";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-PH", options).format(date);
}

function manilaDateFor(value: Date) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function manilaDateToday() {
  return manilaDateFor(new Date());
}

function manilaMinutesNow() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Number(values.hour ?? "0") * 60 + Number(values.minute ?? "0");
}

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isAttendanceDate(program: ProgramRecord, today: string) {
  return isCalendarDate(program.dateFrom)
    && isCalendarDate(program.dateTo)
    && program.dateFrom <= program.dateTo
    && today >= program.dateFrom
    && today <= program.dateTo;
}

function isDailyAttendanceOpen(program: ProgramRecord, today: string, minutes: number) {
  return isAttendanceDate(program, today) && minutes >= 6 * 60 && minutes < 11 * 60;
}

function attendanceDateBounds(dateFrom: string, dateTo: string) {
  if (!isCalendarDate(dateFrom) || !isCalendarDate(dateTo) || dateFrom > dateTo) return null;
  const start = new Date(`${dateFrom}T00:00:00+08:00`);
  const endExclusive = new Date(`${dateTo}T00:00:00+08:00`);
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
  return {
    attendanceStartAt: Timestamp.fromDate(start),
    attendanceEndExclusive: Timestamp.fromDate(endExclusive),
  };
}

function recordAttendanceDate(record: DailyAttendanceRecord) {
  const date = (record.createdAt as { toDate?: () => Date } | undefined)?.toDate?.();
  return date ? manilaDateFor(date) : "";
}

function formatTime(value: string) {
  if (!value) return "";
  const [hours = "0", minutes = "00"] = value.split(":");
  const date = new Date();
  date.setHours(Number(hours), Number(minutes));
  return new Intl.DateTimeFormat("en-PH", { hour: "numeric", minute: "2-digit" }).format(date);
}

function eventRange(program: ProgramRecord) {
  if (!program.dateFrom) return "Dates to be announced";
  if (!program.dateTo || program.dateFrom === program.dateTo) return dateLabel(program.dateFrom);
  const start = new Date(`${program.dateFrom}T12:00:00`);
  const end = new Date(`${program.dateTo}T12:00:00`);
  if (start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth()) {
    return `${new Intl.DateTimeFormat("en-PH", { month: "long" }).format(start)} ${start.getDate()}–${end.getDate()}, ${start.getFullYear()}`;
  }
  return `${dateLabel(program.dateFrom)} – ${dateLabel(program.dateTo)}`;
}

function attendanceDays(program: ProgramRecord) {
  const flowDates = [...new Set((program.flow ?? []).map((item) => item.date).filter(Boolean))].sort();
  if (!program.dateFrom) return flowDates;
  const start = new Date(`${program.dateFrom}T12:00:00Z`);
  const endValue = program.dateTo || program.dateFrom;
  const end = new Date(`${endValue}T12:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return flowDates.length ? flowDates : [program.dateFrom];
  const dates: string[] = [];
  const cursor = new Date(start);
  while (cursor <= end && dates.length < 62) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return [...new Set([...dates, ...flowDates])].sort();
}

function friendlyError(error: unknown) {
  const code = (error as { code?: string })?.code;
  if (code === "auth/invalid-credential" || code === "auth/user-not-found" || code === "auth/wrong-password") return "That email and password combination did not work.";
  if (code === "auth/operation-not-allowed") return "Anonymous sign-in is not enabled in Firebase Authentication yet.";
  if (code === "permission-denied" || code === "firestore/permission-denied") return "Firebase blocked this action. Check the project’s Firestore rules and admin setup.";
  if (code === "auth/network-request-failed") return "Could not reach Firebase. Check your internet connection and try again.";
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<Role>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authView, setAuthView] = useState<"access" | "admin">("access");
  const [accessCode, setAccessCode] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [attendeeRecordBusy, setAttendeeRecordBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; kind: "success" | "error" } | null>(null);
  const [programs, setPrograms] = useState<ProgramRecord[]>([]);
  const [contests, setContests] = useState<ContestEntry[]>([]);
  const [summaries, setSummaries] = useState<AttendeeSummary[]>([]);
  const [declineSummaries, setDeclineSummaries] = useState<AttendanceDeclineSummary[]>([]);
  const [attendees, setAttendees] = useState<AttendeeRecord[]>([]);
  const [attendanceDeclines, setAttendanceDeclines] = useState<AttendanceDeclineRecord[]>([]);
  const [dailyAttendance, setDailyAttendance] = useState<DailyAttendanceRecord[]>([]);
  const [rooms, setRooms] = useState<RoomRecord[]>([]);
  const [assignments, setAssignments] = useState<RoomAssignment[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState("");
  const [attendanceFilter, setAttendanceFilter] = useState<AttendanceFilter>("");
  const [view, setView] = useState<View>("home");
  const [selectedDay, setSelectedDay] = useState("");
  const [todayInManila, setTodayInManila] = useState("");
  const [manilaMinutes, setManilaMinutes] = useState(-1);
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [cantAttendOpen, setCantAttendOpen] = useState(false);
  const [dailyAttendanceOpen, setDailyAttendanceOpen] = useState(false);
  const [dailyAttendanceSending, setDailyAttendanceSending] = useState(false);
  const [dailyAttendanceConfirmation, setDailyAttendanceConfirmation] = useState<DailyAttendanceConfirmation | null>(null);
  const [attendanceSheetOpen, setAttendanceSheetOpen] = useState(false);
  const [actualAttendanceSheetOpen, setActualAttendanceSheetOpen] = useState(false);
  const [absenteesOpen, setAbsenteesOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [programModal, setProgramModal] = useState<ProgramRecord | "new" | null>(null);
  const [contestModal, setContestModal] = useState<ContestEntry | "new" | null>(null);
  const [roomModal, setRoomModal] = useState<RoomRecord | "new" | null>(null);
  const [deleteContestTarget, setDeleteContestTarget] = useState<ContestEntry | null>(null);
  const [deleteRoomTarget, setDeleteRoomTarget] = useState<RoomRecord | null>(null);
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [attendeeSending, setAttendeeSending] = useState(false);

  useEffect(() => {
    const refreshDate = () => {
      setTodayInManila(manilaDateToday());
      setManilaMinutes(manilaMinutesNow());
    };
    refreshDate();
    const interval = window.setInterval(refreshDate, 15_000);
    return () => window.clearInterval(interval);
  }, []);

  const notice = useCallback((text: string, kind: "success" | "error" = "success") => {
    setToast({ text, kind });
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setRole(null);
        setAuthLoading(false);
        return;
      }
      if (nextUser.isAnonymous) {
        const hasAccess = window.localStorage.getItem(ACCESS_STORAGE_KEY) === "active";
        if (hasAccess) {
          setRole("guest");
        } else {
          await signOut(auth);
          setRole(null);
        }
        setAuthLoading(false);
        return;
      }
      try {
        const adminSnapshot = await getDoc(doc(db, "admins", nextUser.uid));
        if (adminSnapshot.exists() && adminSnapshot.data().enabled === true) setRole("admin");
        else {
          setRole(null);
          if (auth.currentUser?.uid === nextUser.uid) await signOut(auth);
        }
      } catch {
        setRole(null);
      } finally {
        setAuthLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (role !== "guest" && role !== "admin") return;
    const stopPrograms = onSnapshot(query(collection(db, "programs"), orderBy("dateFrom", "asc")), (snapshot) => {
      const programRecords = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as ProgramRecord));
      setPrograms(programRecords);
      if (role === "admin") snapshot.docs.forEach((entry) => {
        const programData = entry.data();
        const bounds = attendanceDateBounds(String(programData.dateFrom ?? ""), String(programData.dateTo ?? ""));
        if (!bounds) return;
        const storedStart = (programData.attendanceStartAt as { toMillis?: () => number } | undefined)?.toMillis?.();
        const storedEnd = (programData.attendanceEndExclusive as { toMillis?: () => number } | undefined)?.toMillis?.();
        if (storedStart !== bounds.attendanceStartAt.toMillis() || storedEnd !== bounds.attendanceEndExclusive.toMillis()) {
          void updateDoc(doc(db, "programs", entry.id), bounds).catch((error) => notice(friendlyError(error), "error"));
        }
      });
    }, (error) => notice(friendlyError(error), "error"));
    const stopContests = onSnapshot(collection(db, "contests"), (snapshot) => {
      setContests(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as ContestEntry)));
    }, (error) => notice(friendlyError(error), "error"));
    const stopSummaries = onSnapshot(collection(db, "attendeeSummaries"), (snapshot) => {
      setSummaries(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AttendeeSummary)));
    }, (error) => notice(friendlyError(error), "error"));
    const stopDeclineSummaries = onSnapshot(collection(db, "attendanceDeclineSummaries"), (snapshot) => {
      setDeclineSummaries(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AttendanceDeclineSummary)));
    }, (error) => notice(friendlyError(error), "error"));
    const stopAssignments = onSnapshot(collection(db, "roomAssignments"), (snapshot) => {
      setAssignments(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as RoomAssignment)));
    }, (error) => notice(friendlyError(error), "error"));
    return () => { stopPrograms(); stopContests(); stopSummaries(); stopDeclineSummaries(); stopAssignments(); };
  }, [role, notice]);

  useEffect(() => {
    if (role !== "admin") {
      setAttendees([]);
      setAttendanceDeclines([]);
      setRooms([]);
      setDailyAttendance([]);
      return;
    }
    const stopAttendees = onSnapshot(collection(db, "attendees"), (snapshot) => {
      setAttendees(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AttendeeRecord)));
    }, (error) => notice(friendlyError(error), "error"));
    const stopAttendanceDeclines = onSnapshot(collection(db, "attendanceDeclines"), (snapshot) => {
      setAttendanceDeclines(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AttendanceDeclineRecord)));
    }, (error) => notice(friendlyError(error), "error"));
    const stopRooms = onSnapshot(collection(db, "rooms"), (snapshot) => {
      setRooms(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as RoomRecord)));
    }, (error) => notice(friendlyError(error), "error"));
    const stopDailyAttendance = onSnapshot(collection(db, "dailyAttendance"), (snapshot) => {
      setDailyAttendance(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as DailyAttendanceRecord)));
    }, (error) => notice(friendlyError(error), "error"));
    return () => { stopAttendees(); stopAttendanceDeclines(); stopRooms(); stopDailyAttendance(); };
  }, [role, notice]);

  useEffect(() => {
    if (role !== "admin" || !attendees.length || !summaries.length) return;
    const positionUpdates = new Map<string, string>();
    attendees.forEach((attendee) => {
      const position = attendee.position?.trim() || attendee.designation?.trim() || "";
      const identity = { firstName: attendee.firstName, lastName: attendee.lastName };
      summaries.filter((summary) => summary.programId === attendee.programId && summary.position === undefined
        && (summary.id === attendee.id || (() => {
          const summaryIdentity = summaryNameIdentity(summary);
          return summaryIdentity !== null && attendeeNameIdentitiesMatch(identity, summaryIdentity);
        })()))
        .forEach((summary) => positionUpdates.set(summary.id, position));
    });
    if (!positionUpdates.size) return;
    void (async () => {
      const updates = [...positionUpdates.entries()];
      for (let start = 0; start < updates.length; start += 450) {
        const batch = writeBatch(db);
        updates.slice(start, start + 450).forEach(([summaryId, position]) => {
          batch.update(doc(db, "attendeeSummaries", summaryId), { position });
        });
        await batch.commit();
      }
    })().catch((error) => notice(friendlyError(error), "error"));
  }, [attendees, role, summaries, notice]);

  useEffect(() => {
    if (!programs.length) {
      setSelectedProgramId("");
      return;
    }
    if (!programs.some((program) => program.id === selectedProgramId)) setSelectedProgramId(programs[0].id);
  }, [programs, selectedProgramId]);

  useEffect(() => {
    if (toast === null) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const selectedProgram = programs.find((program) => program.id === selectedProgramId) ?? null;
  const selectedFlow = useMemo(() => [...(selectedProgram?.flow ?? [])].sort((a, b) => `${a.date}-${a.startTime}`.localeCompare(`${b.date}-${b.startTime}`)), [selectedProgram]);
  const flowDays = useMemo(() => [...new Set(selectedFlow.map((entry) => entry.date).filter(Boolean))], [selectedFlow]);
  const day = flowDays.includes(selectedDay) ? selectedDay : flowDays[0] ?? "";
  const visibleFlow = selectedFlow.filter((entry) => !day || entry.date === day);
  const selectedSummaries = summaries.filter((entry) => entry.programId === selectedProgramId);
  const selectedDeclineSummaries = declineSummaries.filter((entry) => entry.programId === selectedProgramId);
  const selectedAttendanceDeclines = useMemo(() => uniqueAttendeeRecords(attendanceDeclines.filter((entry) => entry.programId === selectedProgramId)), [attendanceDeclines, selectedProgramId]);
  const uniqueSelectedSummaries = useMemo(() => {
    const declineRecords = [...selectedDeclineSummaries, ...selectedAttendanceDeclines];
    const declineIds = new Set(declineRecords.map((entry) => entry.id));
    const declineIdentities = declineRecords
      .map(summaryNameIdentity)
      .filter((identity): identity is AttendeeNameIdentity => identity !== null);
    return uniqueAttendeeSummaries(selectedSummaries).filter((summary) => {
      if (declineIds.has(summary.id)) return false;
      const identity = summaryNameIdentity(summary);
      return !identity || !declineIdentities.some((declined) => attendeeNameIdentitiesMatch(identity, declined));
    });
  }, [selectedSummaries, selectedDeclineSummaries, selectedAttendanceDeclines]);
  const existingAttendanceResponses: AttendeeNameSummary[] = [...uniqueSelectedSummaries, ...selectedDeclineSummaries];
  const selectedProgramAttendees = useMemo(() => {
    const confirmedIds = new Set(uniqueSelectedSummaries.map((summary) => summary.id));
    const confirmedIdentities = uniqueSelectedSummaries
      .map(summaryNameIdentity)
      .filter((identity): identity is AttendeeNameIdentity => identity !== null);
    return uniqueAttendeeRecords(attendees.filter((attendee) => attendee.programId === selectedProgramId))
      .filter((attendee) => {
        if (confirmedIds.has(attendee.id)) return true;
        const identity: AttendeeNameIdentity = { firstName: attendee.firstName, lastName: attendee.lastName };
        return confirmedIdentities.some((confirmed) => attendeeNameIdentitiesMatch(identity, confirmed));
      });
  }, [attendees, selectedProgramId, uniqueSelectedSummaries]);
  const counts = useMemo(() => {
    const all = uniqueSelectedSummaries;
    const sexCount = (list: AttendeeSummary[], sex: "Male" | "Female") => list.filter((item) => item.sexAtBirth === sex).length;
    const billeted = all.filter((item) => item.billeting === "Yes");
    const noBilleting = all.filter((item) => item.billeting === "No");
    return {
      confirmed: { male: sexCount(all, "Male"), female: sexCount(all, "Female"), total: all.length },
      billeted: { male: sexCount(billeted, "Male"), female: sexCount(billeted, "Female"), total: billeted.length },
      noBilleting: { male: sexCount(noBilleting, "Male"), female: sexCount(noBilleting, "Female"), total: noBilleting.length },
    };
  }, [uniqueSelectedSummaries]);
  const programRooms = rooms.filter((room) => room.programId === selectedProgramId);
  const programContests = contests.filter((contest) => contest.programId === selectedProgramId);
  const allProgramAssignments = assignments.filter((assignment) => assignment.programId === selectedProgramId);
  const eligibleRoomAttendeeIds = new Set(uniqueSelectedSummaries
    .filter((summary) => summary.billeting === "Yes" && summary.includeInRoomAssignment === true && summary.roomAssignmentApproval === "Approved")
    .map((summary) => summary.id));
  const programAssignments = allProgramAssignments.filter((assignment) => eligibleRoomAttendeeIds.has(assignment.attendeeId));
  const unassignedCount = selectedProgramAttendees.filter((attendee) => eligibleRoomAttendeeIds.has(attendee.id) && !programAssignments.some((entry) => entry.attendeeId === attendee.id)).length;

  async function enterGuest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (accessCode.trim().toLowerCase() !== PASSCODE) {
      notice("That access code is not valid. Please try again.", "error");
      return;
    }
    setBusy(true);
    try {
      window.localStorage.setItem(ACCESS_STORAGE_KEY, "active");
      await signInAnonymously(auth);
      setAccessCode("");
    } catch (error) {
      window.localStorage.removeItem(ACCESS_STORAGE_KEY);
      notice(friendlyError(error), "error");
    } finally {
      setBusy(false);
    }
  }

  async function enterAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const credential = await signInWithEmailAndPassword(auth, adminEmail.trim(), adminPassword);
      const adminSnapshot = await getDoc(doc(db, "admins", credential.user.uid));
      if (!adminSnapshot.exists() || adminSnapshot.data().enabled !== true) {
        await signOut(auth);
        throw new Error("This account does not have Secretariat admin access yet.");
      }
      setRole("admin");
      setAdminPassword("");
    } catch (error) {
      notice(friendlyError(error), "error");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setLogoutConfirmOpen(false);
    window.localStorage.removeItem(ACCESS_STORAGE_KEY);
    await signOut(auth);
    setView("home");
    setAbsenteesOpen(false);
    setPrograms([]); setContests([]); setSummaries([]); setAssignments([]); setAttendees([]); setRooms([]); setDailyAttendance([]);
  }

  async function saveProgram(values: Omit<ProgramRecord, "id">, id?: string) {
    setBusy(true);
    try {
      const programId = id ?? doc(collection(db, "programs")).id;
      await setDoc(doc(db, "programs", programId), {
        ...values,
        ...(attendanceDateBounds(values.dateFrom, values.dateTo) ?? {}),
        updatedAt: serverTimestamp(),
        ...(id ? {} : { createdAt: serverTimestamp() }),
      }, { merge: true });
      setSelectedProgramId(programId);
      setProgramModal(null);
      setView("programs");
      notice(id ? "Program details updated." : "Program added to the list.");
    } catch (error) {
      notice(friendlyError(error), "error");
    } finally { setBusy(false); }
  }

  async function removeProgram(program: ProgramRecord) {
    if (!window.confirm(`Delete “${program.title}”? This does not remove its attendance records.`)) return;
    try {
      await deleteDoc(doc(db, "programs", program.id));
      notice("Program removed.");
    } catch (error) { notice(friendlyError(error), "error"); }
  }

  async function saveContest(values: Omit<ContestEntry, "id" | "createdAt" | "updatedAt">, id?: string) {
    setBusy(true);
    try {
      const contestId = id ?? doc(collection(db, "contests")).id;
      await setDoc(doc(db, "contests", contestId), {
        ...values,
        updatedAt: serverTimestamp(),
        ...(id ? {} : { createdAt: serverTimestamp() }),
      }, { merge: true });
      setSelectedProgramId(values.programId);
      setContestModal(null);
      setView("contest-entries");
      notice(id ? "Contest entry updated." : "Contest entry added.");
    } catch (error) {
      notice(friendlyError(error), "error");
    } finally { setBusy(false); }
  }

  async function removeContest(contest: ContestEntry) {
    try {
      await deleteDoc(doc(db, "contests", contest.id));
      setDeleteContestTarget(null);
      notice("Contest entry removed.");
    } catch (error) { notice(friendlyError(error), "error"); }
  }

  async function saveRoom(values: Omit<RoomRecord, "id" | "finalized">, id?: string) {
    setBusy(true);
    try {
      const roomId = id ?? doc(collection(db, "rooms")).id;
      await setDoc(doc(db, "rooms", roomId), { ...values, finalized: false, updatedAt: serverTimestamp() }, { merge: true });
      const priorAssignments = assignments.filter((assignment) => assignment.programId === values.programId);
      for (let start = 0; start < priorAssignments.length; start += 450) {
        const batch = writeBatch(db);
        priorAssignments.slice(start, start + 450).forEach((assignment) => batch.delete(doc(db, "roomAssignments", assignment.id)));
        await batch.commit();
      }
      for (const savedRoom of rooms.filter((entry) => entry.programId === values.programId)) await updateDoc(doc(db, "rooms", savedRoom.id), { finalized: false });
      setRoomModal(null);
      notice(id ? "Room updated. Finalize room assignments again to apply the new capacity." : "Room added.");
    } catch (error) { notice(friendlyError(error), "error"); }
    finally { setBusy(false); }
  }

  async function removeRoom(room: RoomRecord) {
    try {
      const oldAssignments = assignments.filter((entry) => entry.programId === room.programId);
      for (let start = 0; start < oldAssignments.length; start += 450) {
        const batch = writeBatch(db);
        oldAssignments.slice(start, start + 450).forEach((entry) => batch.delete(doc(db, "roomAssignments", entry.id)));
        await batch.commit();
      }
      await deleteDoc(doc(db, "rooms", room.id));
      for (const other of rooms.filter((entry) => entry.programId === room.programId && entry.id !== room.id)) {
        await updateDoc(doc(db, "rooms", other.id), { finalized: false });
      }
      setDeleteRoomTarget(null);
      notice("Room removed. Finalize assignments again when the room list is ready.");
    } catch (error) { notice(friendlyError(error), "error"); }
  }

  async function finalizeRoomAssignments() {
    const roomsToFill = [...programRooms].sort((a, b) => `${a.building}-${a.roomNo}`.localeCompare(`${b.building}-${b.roomNo}`));
    const people = attendees
      .filter((attendee) => attendee.programId === selectedProgramId && eligibleRoomAttendeeIds.has(attendee.id))
      .sort((a, b) => `${a.sexAtBirth}-${a.lastName}-${a.firstName}`.localeCompare(`${b.sexAtBirth}-${b.lastName}-${b.firstName}`));
    const remaining = new Map(roomsToFill.map((room) => [room.id, Math.max(0, room.capacity)]));
    const created: RoomAssignment[] = [];
    for (const person of people) {
      const room = roomsToFill.find((candidate) => candidate.sexScope === person.sexAtBirth && (remaining.get(candidate.id) ?? 0) > 0);
      if (!room) continue;
      remaining.set(room.id, (remaining.get(room.id) ?? 1) - 1);
      created.push({
        id: person.id, programId: selectedProgramId, attendeeId: person.id,
        attendeeName: displayName(person), sexAtBirth: person.sexAtBirth,
        building: room.building, roomNo: room.roomNo, sexScope: room.sexScope,
      });
    }
    setBusy(true);
    try {
      for (let start = 0; start < allProgramAssignments.length; start += 450) {
        const batch = writeBatch(db);
        allProgramAssignments.slice(start, start + 450).forEach((entry) => batch.delete(doc(db, "roomAssignments", entry.id)));
        await batch.commit();
      }
      for (let start = 0; start < created.length; start += 400) {
        const batch = writeBatch(db);
        created.slice(start, start + 400).forEach((entry) => batch.set(doc(db, "roomAssignments", entry.id), { ...entry, updatedAt: serverTimestamp() }));
        await batch.commit();
      }
      for (let start = 0; start < roomsToFill.length; start += 450) {
        const batch = writeBatch(db);
        roomsToFill.slice(start, start + 450).forEach((room) => batch.update(doc(db, "rooms", room.id), { finalized: true, finalizedAt: serverTimestamp() }));
        await batch.commit();
      }
      setFinalizeOpen(false);
      notice(`${created.length} attendee${created.length === 1 ? "" : "s"} assigned. ${people.length - created.length} still need a room.`);
    } catch (error) { notice(friendlyError(error), "error"); }
    finally { setBusy(false); }
  }

  async function submitAttendance(values: AttendeeFormValues) {
    if (!user || !selectedProgram) return;
    const firstName = values.firstName.trim();
    const lastName = values.lastName.trim();
    const nameKey = attendeeNameKey(firstName, lastName);
    if (!nameKey) {
      notice("Enter both your first and last name to confirm attendance.", "error");
      return;
    }
    if (!hasCompletedProfileChoices(values) || values.billeting === "" || values.hasAllergy === "") {
      notice("Complete all required selections before confirming attendance.", "error");
      return;
    }
    setAttendeeSending(true);
    try {
      const currentSummarySnapshot = await getDocs(query(collection(db, "attendeeSummaries"), where("programId", "==", selectedProgram.id)));
      const currentSummaries = currentSummarySnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AttendeeSummary));
      const currentDeclineSnapshot = await getDocs(query(collection(db, "attendanceDeclineSummaries"), where("programId", "==", selectedProgram.id)));
      const currentDeclines = currentDeclineSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AttendanceDeclineSummary));
      if (hasDuplicateAttendee([...currentSummaries, ...currentDeclines], firstName, lastName)) {
        notice("A response already exists for this first and last name.", "error");
        return;
      }

      const attendeeId = await attendeeDocumentId(selectedProgram.id, nameKey);
      const attendeeRef = doc(db, "attendees", attendeeId);
      const summaryRef = doc(db, "attendeeSummaries", attendeeId);
      const declineSummaryRef = doc(db, "attendanceDeclineSummaries", attendeeId);
      const middleName = values.middleName.trim();
      const suffix = values.suffix.trim();
      const name = [firstName, middleName, lastName, suffix].filter(Boolean).join(" ");
      const data: Omit<AttendeeRecord, "id"> = {
        programId: selectedProgram.id,
        firstName, middleName, lastName, suffix,
        sexAtBirth: values.gender, gender: values.gender, lgbtqia: values.lgbtqia,
        province: "", municipality: "", barangay: "",
        office: values.office.trim(), position: values.designation.trim(), designation: values.designation.trim(),
        createdBy: user.uid,
        birthdate: values.birthdate, indigenous: values.indigenous, tribe: values.indigenous === "Yes" ? values.tribe.trim() : "",
        pwd: values.pwd, soloParent: values.soloParent,
        contactNo: values.contactNo.trim(), email: values.email.trim(), billeting: values.billeting,
        includeInRoomAssignment: values.includeInRoomAssignment,
        hasAllergy: values.hasAllergy,
        foodAllergy: values.hasAllergy === "Yes" ? values.foodAllergy.trim() : "",
      };
      await runTransaction(db, async (transaction) => {
        const [existingSummary, existingDecline] = await Promise.all([
          transaction.get(summaryRef), transaction.get(declineSummaryRef),
        ]);
        if (existingSummary.exists() || existingDecline.exists()) throw new Error(DUPLICATE_ATTENDANCE_ERROR);
        transaction.set(attendeeRef, { ...data, createdAt: serverTimestamp() });
        transaction.set(summaryRef, {
          programId: selectedProgram.id, name, firstName, lastName, sexAtBirth: values.gender, office: values.office.trim(),
          billeting: values.billeting, includeInRoomAssignment: values.includeInRoomAssignment,
          roomAssignmentApproval: values.includeInRoomAssignment && values.billeting === "Yes" ? "Pending" : "Disapproved",
          createdAt: serverTimestamp(),
        });
      });
      setAttendanceOpen(false);
      notice("Your attendance has been confirmed. We’ll see you there!");
    } catch (error) {
      if (error instanceof Error && error.message === DUPLICATE_ATTENDANCE_ERROR) notice("A response already exists for this first and last name.", "error");
      else notice(friendlyError(error), "error");
    }
    finally { setAttendeeSending(false); }
  }

  async function submitAttendanceDecline(values: AttendanceDeclineValues, purpose: string) {
    if (!user || !selectedProgram) return;
    const firstName = values.firstName.trim();
    const lastName = values.lastName.trim();
    const nameKey = attendeeNameKey(firstName, lastName);
    const cleanPurpose = purpose.trim();
    if (!nameKey) {
      notice("Enter both your first and last name to continue.", "error");
      return;
    }
    if (cleanPurpose.length < 5 || cleanPurpose.length > 240) {
      notice("Enter a valid reason between 5 and 240 characters.", "error");
      return;
    }

    setAttendeeSending(true);
    try {
      const [currentSummarySnapshot, currentDeclineSnapshot] = await Promise.all([
        getDocs(query(collection(db, "attendeeSummaries"), where("programId", "==", selectedProgram.id))),
        getDocs(query(collection(db, "attendanceDeclineSummaries"), where("programId", "==", selectedProgram.id))),
      ]);
      const currentSummaries = currentSummarySnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AttendeeSummary));
      const currentDeclines = currentDeclineSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AttendanceDeclineSummary));
      if (hasDuplicateAttendee([...currentSummaries, ...currentDeclines], firstName, lastName)) {
        notice("A response already exists for this first and last name.", "error");
        return;
      }

      const responseId = await attendeeDocumentId(selectedProgram.id, nameKey);
      const summaryRef = doc(db, "attendanceDeclineSummaries", responseId);
      const declineRef = doc(db, "attendanceDeclines", responseId);
      const middleName = values.middleName.trim();
      const suffix = values.suffix.trim();
      const name = [firstName, middleName, lastName, suffix].filter(Boolean).join(" ");
      const declineData = {
        programId: selectedProgram.id,
        name, firstName, middleName, lastName, suffix,
        purpose: cleanPurpose, createdBy: user.uid,
      };
      await runTransaction(db, async (transaction) => {
        const [existingConfirmation, existingDecline] = await Promise.all([
          transaction.get(doc(db, "attendeeSummaries", responseId)), transaction.get(summaryRef),
        ]);
        if (existingConfirmation.exists() || existingDecline.exists()) throw new Error(DUPLICATE_ATTENDANCE_ERROR);
        transaction.set(declineRef, { ...declineData, createdAt: serverTimestamp() });
        transaction.set(summaryRef, { programId: selectedProgram.id, name, firstName, lastName, createdAt: serverTimestamp() });
      });
      setCantAttendOpen(false);
      notice("Your response has been recorded. Thank you for letting us know.");
    } catch (error) {
      if (error instanceof Error && error.message === DUPLICATE_ATTENDANCE_ERROR) notice("A response already exists for this first and last name.", "error");
      else notice(friendlyError(error), "error");
    }
    finally { setAttendeeSending(false); }
  }

  async function submitDailyAttendance(values: DailyAttendanceValues) {
    if (!user || !selectedProgram) return;
    if (!hasCompletedProfileChoices(values)) {
      notice("Complete all required selections before submitting attendance.", "error");
      return;
    }
    const attendanceDate = manilaDateToday();
    if (!isDailyAttendanceOpen(selectedProgram, attendanceDate, manilaMinutesNow())) {
      notice("Attendance can only be submitted on program dates from 6:00 AM to 11:00 AM Manila time.", "error");
      return;
    }
    setDailyAttendanceSending(true);
    try {
      await addDoc(collection(db, "dailyAttendance"), {
        programId: selectedProgram.id,
        firstName: values.firstName.trim(), middleName: values.middleName.trim(), lastName: values.lastName.trim(), suffix: values.suffix,
        sexAtBirth: values.gender, gender: values.gender, lgbtqia: values.lgbtqia,
        designation: values.designation.trim(), birthdate: values.birthdate,
        indigenous: values.indigenous, tribe: values.indigenous === "Yes" ? values.tribe.trim() : "",
        pwd: values.pwd, soloParent: values.soloParent,
        office: values.office.trim(), email: values.email.trim(), contactNo: values.contactNo.trim(),
        createdBy: user.uid, createdAt: serverTimestamp(),
      });
      setDailyAttendanceOpen(false);
      setDailyAttendanceConfirmation({ ...values, programTitle: selectedProgram.title, attendanceDate });
    } catch (error) {
      notice(friendlyError(error), "error");
    } finally {
      setDailyAttendanceSending(false);
    }
  }

  async function updateRoomAssignmentApproval(attendeeId: string, approval: "Approved" | "Disapproved") {
    const attendee = attendees.find((entry) => entry.id === attendeeId);
    if (!user || role !== "admin" || !attendee) return;
    if (approval === "Approved" && (attendee.includeInRoomAssignment !== true || attendee.billeting !== "Yes")) {
      notice("Only attendees who opted in and requested billeting can be approved for room assignment.", "error");
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "attendees", attendeeId), { roomAssignmentApproval: approval, roomAssignmentReviewedAt: serverTimestamp() });
      batch.update(doc(db, "attendeeSummaries", attendeeId), { roomAssignmentApproval: approval, roomAssignmentReviewedAt: serverTimestamp() });
      if (approval === "Disapproved") {
        assignments.filter((entry) => entry.attendeeId === attendeeId).forEach((entry) => batch.delete(doc(db, "roomAssignments", entry.id)));
      }
      await batch.commit();
      notice(approval === "Approved" ? "Attendee approved for room assignment." : "Attendee moved to Without Billeting.");
    } catch (error) { notice(friendlyError(error), "error"); }
  }

  async function saveConfirmedAttendee(attendee: AttendeeRecord, values: AttendeeEditValues) {
    if (!user || role !== "admin") return false;
    const firstName = values.firstName.trim();
    const lastName = values.lastName.trim();
    if (!attendeeNameKey(firstName, lastName)) {
      notice("Enter both a first name and last name.", "error");
      return false;
    }
    const currentIdentity = { firstName: attendee.firstName, lastName: attendee.lastName };
    const otherResponses = existingAttendanceResponses.filter((response) => {
      const identity = summaryNameIdentity(response);
      return !identity || !attendeeNameIdentitiesMatch(identity, currentIdentity);
    });
    if (hasDuplicateAttendee(otherResponses, firstName, lastName)) {
      notice("An attendee or Can’t Attend response already uses that first and last name.", "error");
      return false;
    }

    const middleName = values.middleName.trim();
    const suffix = values.suffix.trim();
    const position = values.position.trim();
    const office = values.office.trim();
    const fullName = [firstName, middleName, lastName, suffix].filter(Boolean).join(" ");
    setAttendeeRecordBusy(true);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "attendees", attendee.id), {
        firstName, middleName, lastName, suffix, position, designation: position, office,
      });
      const summaryDocs = summaries.filter((summary) => {
        if (summary.programId !== attendee.programId) return false;
        if (summary.id === attendee.id) return true;
        const identity = summaryNameIdentity(summary);
        return identity !== null && attendeeNameIdentitiesMatch(identity, currentIdentity);
      });
      (summaryDocs.length ? summaryDocs : [{ id: attendee.id }]).forEach((summary) => {
        batch.update(doc(db, "attendeeSummaries", summary.id), { name: fullName, firstName, lastName, position, office });
      });
      const previousKey = attendeeNameKey(attendee.firstName, attendee.lastName);
      dailyAttendance.filter((record) => record.programId === attendee.programId
        && attendeeNameKey(record.firstName, record.lastName) === previousKey)
        .forEach((record) => batch.update(doc(db, "dailyAttendance", record.id), {
          firstName, middleName, lastName, suffix, designation: position, office,
        }));
      assignments.filter((assignment) => assignment.attendeeId === attendee.id)
        .forEach((assignment) => batch.update(doc(db, "roomAssignments", assignment.id), { attendeeName: fullName }));
      await batch.commit();
      notice("Confirmed attendee updated.");
      return true;
    } catch (error) {
      notice(friendlyError(error), "error");
      return false;
    } finally { setAttendeeRecordBusy(false); }
  }

  async function deleteConfirmedAttendee(attendee: AttendeeRecord) {
    if (!user || role !== "admin") return false;
    const nameKey = attendeeNameKey(attendee.firstName, attendee.lastName);
    const matchesName = (firstName: string, lastName: string) => Boolean(nameKey)
      && attendeeNameKey(firstName, lastName) === nameKey;
    const targetAttendees = attendees.filter((record) => record.programId === attendee.programId
      && (record.id === attendee.id || matchesName(record.firstName, record.lastName)));
    const targetIds = new Set(targetAttendees.map((record) => record.id));
    const targetSummaries = summaries.filter((summary) => {
      if (summary.programId !== attendee.programId) return false;
      if (summary.id === attendee.id) return true;
      const identity = summaryNameIdentity(summary);
      return identity !== null && attendeeNameIdentitiesMatch(identity, { firstName: attendee.firstName, lastName: attendee.lastName });
    });
    const targetCheckIns = dailyAttendance.filter((record) => record.programId === attendee.programId
      && matchesName(record.firstName, record.lastName));
    const targetAssignments = assignments.filter((record) => record.programId === attendee.programId && targetIds.has(record.attendeeId));
    const references = [
      ...targetAttendees.map((record) => doc(db, "attendees", record.id)),
      ...targetSummaries.map((record) => doc(db, "attendeeSummaries", record.id)),
      ...targetCheckIns.map((record) => doc(db, "dailyAttendance", record.id)),
      ...targetAssignments.map((record) => doc(db, "roomAssignments", record.id)),
    ];
    const uniqueReferences = [...new Map(references.map((reference) => [reference.path, reference])).values()];
    const roomsToReopen = rooms.filter((room) => targetAssignments.some((assignment) => assignment.programId === room.programId
      && assignment.building === room.building && assignment.roomNo === room.roomNo));

    setAttendeeRecordBusy(true);
    try {
      for (let start = 0; start < uniqueReferences.length; start += 450) {
        const batch = writeBatch(db);
        uniqueReferences.slice(start, start + 450).forEach((reference) => batch.delete(reference));
        await batch.commit();
      }
      for (let start = 0; start < roomsToReopen.length; start += 450) {
        const batch = writeBatch(db);
        roomsToReopen.slice(start, start + 450).forEach((room) => batch.update(doc(db, "rooms", room.id), { finalized: false }));
        await batch.commit();
      }
      notice("Confirmed attendee and related records removed.");
      return true;
    } catch (error) {
      notice(friendlyError(error), "error");
      return false;
    } finally { setAttendeeRecordBusy(false); }
  }

  function goTo(nextView: View) {
    setView(nextView);
    if (nextView === "program" && !selectedProgramId && programs[0]) setSelectedProgramId(programs[0].id);
  }

  const signedIn = role !== null;

  return (
    <main className="app-shell">
      <div className="ambient ambient-one" aria-hidden="true" /><div className="ambient ambient-two" aria-hidden="true" />
      {signedIn && <header className="topbar">
        <button className="brand" type="button" onClick={() => signedIn && goTo("home")} aria-label="The Secretariat home">
          <span className="brand-mark"><Image src="/white-logo.png" alt="" width={40} height={40} /></span>
          <span className="brand-copy"><strong>THE SECRETARIAT</strong><small>PROGRAMS · PEOPLE · PLACE</small></span>
        </button>
        <nav className="main-nav" aria-label="Main navigation">
            {role === "guest" ? <>
              <NavButton active={view === "program"} onClick={() => goTo("program")} icon={<CalendarDays size={16} />}>Program</NavButton>
              <NavButton active={view === "contest"} onClick={() => goTo("contest")} icon={<Trophy size={16} />}>Contest</NavButton>
              <NavButton active={view === "rooms"} onClick={() => goTo("rooms")} icon={<DoorOpen size={16} />}>Room Assignment</NavButton>
            </> : <>
              <NavButton active={view === "programs"} onClick={() => goTo("programs")} icon={<CalendarDays size={16} />}>Program List</NavButton>
              <NavButton active={view === "contest-entries"} onClick={() => goTo("contest-entries")} icon={<Trophy size={16} />}>Contest Entries</NavButton>
              <NavButton active={view === "room-management"} onClick={() => goTo("room-management")} icon={<DoorOpen size={16} />}>Room Management</NavButton>
            </>}
            <button className="logout-button" type="button" onClick={() => setLogoutConfirmOpen(true)} aria-label="Log out" title="Log out"><LogOut size={17} /></button>
        </nav>
      </header>}

      {authLoading ? <div className="loading-screen"><div className="loading-indicator"><LoaderCircle size={25} /></div><p>Loading Secretariat workspace…</p></div> : !signedIn ? (
        <section className="login-page">
          <div className="login-intro"><span className="eyebrow"><span className="eyebrow-line" /> THE SECRETARIAT</span><h1>Manage events.<br /><em>With confidence.</em></h1><p>Coordinate program schedules, attendance, and room assignments in one place.</p></div>
          <div className="login-card clay-card">
            <h2>{authView === "access" ? "Welcome." : "Login."}</h2>
            <p>{authView === "access" ? "Enter the access code to view your program and confirm attendance." : "Use your Secretariat admin account to manage the event."}</p>
            {authView === "access" ? <form className="auth-form" onSubmit={enterGuest}>
              <label className="field"><span>Access code</span><div className="input-wrap"><KeyRound size={17} /><input autoComplete="off" value={accessCode} onChange={(event) => setAccessCode(event.target.value)} type="password" placeholder="Enter your access code" required /></div></label>
              <button className="button button-primary button-full" disabled={busy}>{busy ? <><span className="button-spinner" /> Opening…</> : <>Continue <ArrowRight size={17} /></>}</button>
            </form> : <form className="auth-form" onSubmit={enterAdmin}>
              <label className="field"><span>Email address</span><div className="input-wrap"><Mail size={17} /><input autoComplete="username" value={adminEmail} onChange={(event) => setAdminEmail(event.target.value)} type="email" placeholder="name@office.gov.ph" required /></div></label>
              <label className="field"><span>Password</span><div className="input-wrap"><KeyRound size={17} /><input autoComplete="current-password" value={adminPassword} onChange={(event) => setAdminPassword(event.target.value)} type="password" placeholder="Enter your password" required /></div></label>
              <button className="button button-primary button-full" disabled={busy}>{busy ? <><span className="button-spinner" /> Signing in…</> : <>Sign in <ArrowRight size={17} /></>}</button>
            </form>}
            <div className="login-divider"><span /> <small>OR</small> <span /></div>
            <button className="text-link" type="button" onClick={() => setAuthView(authView === "access" ? "admin" : "access")}>{authView === "access" ? "Login" : "Back to access code"}<ArrowRight size={15} /></button>
          </div>
          <div className="login-footnote">Event details, attendance, and billeting in one workspace.</div>
        </section>
      ) : <>
        <section className="page-wrap">
          <div className="welcome-row">
            <div><span className="eyebrow"><span className="eyebrow-line" /> {role === "admin" ? "ADMIN WORKSPACE" : "EVENT WORKSPACE"}</span><h1>{view === "home" ? <>Event overview.<br /><em>Daily operations.</em></> : view === "program" ? <>Program<br /><em>schedule.</em></> : view === "contest" ? <>Contest<br /><em>details.</em></> : view === "rooms" ? <>Room<br /><em>assignments.</em></> : view === "programs" ? <>Program<br /><em>management.</em></> : view === "contest-entries" ? <>Contest<br /><em>entries.</em></> : <>Room<br /><em>management.</em></>}</h1></div>
            <div className="welcome-decoration"><div className="decoration-ring"><Image src="/colored-logo.png" alt="" width={43} height={43} /></div></div>
          </div>

          {view === "home" && <>
            <ProgramChooser programs={programs} selectedId={selectedProgramId} onChange={setSelectedProgramId} attendanceFilter={attendanceFilter} onAttendanceFilterChange={setAttendanceFilter} showDeclinesFilter={role === "admin"} />
            <StatsPanel counts={counts} summaries={uniqueSelectedSummaries} confirmedAttendees={selectedProgramAttendees} declines={selectedAttendanceDeclines} programTitle={selectedProgram?.title ?? "Select a program"} attendanceFilter={attendanceFilter} isAdmin={role === "admin"} canViewAttendanceSheet={role === "admin"} attendeeMutationBusy={attendeeRecordBusy} onEditAttendee={saveConfirmedAttendee} onDeleteAttendee={deleteConfirmedAttendee} onApprovalChange={updateRoomAssignmentApproval} onViewConfirmationAttendanceSheet={() => setAttendanceSheetOpen(true)} onViewActualAttendanceSheet={() => setActualAttendanceSheetOpen(true)} />
            {role === "admin" && <DailyAttendancePanel program={selectedProgram} records={dailyAttendance.filter((entry) => entry.programId === selectedProgramId)} onViewAbsentees={() => selectedProgram && setAbsenteesOpen(true)} />}
            <section className="dashboard-lower">
              <div className="clay-card home-feature">
                <div className="feature-icon"><CalendarDays size={21} /></div><div className="feature-copy"><span className="eyebrow">UP NEXT</span><h2>{selectedProgram?.title ?? "Your program is taking shape"}</h2><p>{selectedProgram ? <><span>{eventRange(selectedProgram)}</span> · {selectedProgram.venue ? <button type="button" className="location-link" onClick={() => setMapOpen(true)} aria-haspopup="dialog" aria-label={`View map for ${selectedProgram.venue}`}><MapPin size={14} aria-hidden="true" /><span>{selectedProgram.venue}</span></button> : "Venue to be announced"}</> : "Once a program is published, its schedule and attendee counts will appear here."}</p></div>
                <button className="icon-arrow" onClick={() => goTo(role === "admin" ? "programs" : "program")} aria-label="Open program"><ArrowRight size={19} /></button>
              </div>
            </section>
          </>}

          {view === "program" && <ProgramPage onViewMap={() => setMapOpen(true)} programs={programs} program={selectedProgram} onSelect={setSelectedProgramId} selectedId={selectedProgramId} flow={visibleFlow} days={flowDays} activeDay={day} onDayChange={setSelectedDay} onConfirm={() => selectedProgram && setAttendanceOpen(true)} onDecline={() => selectedProgram && setCantAttendOpen(true)} attendanceAvailable={Boolean(selectedProgram && isDailyAttendanceOpen(selectedProgram, todayInManila, manilaMinutes))} onAttendanceHere={() => { if (selectedProgram && isDailyAttendanceOpen(selectedProgram, manilaDateToday(), manilaMinutesNow())) setDailyAttendanceOpen(true); }} />}
          {view === "contest" && <ContestPage contests={programContests} programs={programs} selectedId={selectedProgramId} onSelect={setSelectedProgramId} />}
          {view === "rooms" && <RoomAssignmentPage assignments={programAssignments} programs={programs} selectedId={selectedProgramId} onSelect={setSelectedProgramId} />}
          {view === "programs" && <ProgramManagement programs={programs} onCreate={() => setProgramModal("new")} onEdit={(program) => setProgramModal(program)} onDelete={removeProgram} />}
          {view === "contest-entries" && <ContestManagement contests={programContests} programs={programs} selectedId={selectedProgramId} onSelect={setSelectedProgramId} onCreate={() => setContestModal("new")} onEdit={(contest) => setContestModal(contest)} onDelete={setDeleteContestTarget} />}
          {view === "room-management" && <RoomManagement programs={programs} program={selectedProgram} rooms={programRooms} assignments={programAssignments} attendees={selectedProgramAttendees} unassignedCount={unassignedCount} onSelect={setSelectedProgramId} onCreate={() => setRoomModal("new")} onEdit={(room) => setRoomModal(room)} onDelete={setDeleteRoomTarget} onFinalize={() => setFinalizeOpen(true)} />}

          <footer className="page-footer"><span>PROGRAMS · PEOPLE · PLACE</span></footer>
        </section>
      </>}

      {mapOpen && selectedProgram?.venue && <ModalFrame title={selectedProgram.venue} eyebrow="EVENT LOCATION" onClose={() => setMapOpen(false)} className="map-modal"><div className="map-modal-frame"><iframe title={`Map showing ${selectedProgram.venue}`} src={VENUE_MAP_EMBED_URL} loading="eager" referrerPolicy="no-referrer-when-downgrade" allowFullScreen /></div><div className="map-modal-details"><a className="button button-primary" href={VENUE_DIRECTIONS_URL} target="_blank" rel="noopener noreferrer">Get Direction <ArrowRight size={16} /></a></div></ModalFrame>}
      {attendanceSheetOpen && role === "admin" && selectedProgram && <AttendanceSheetView program={selectedProgram} confirmedAttendees={uniqueSelectedSummaries} attendeeDetails={selectedProgramAttendees} onClose={() => setAttendanceSheetOpen(false)} />}
      {actualAttendanceSheetOpen && role === "admin" && selectedProgram && <AttendanceSheetView program={selectedProgram} confirmedAttendees={[]} attendeeDetails={[]} dailyAttendance={dailyAttendance.filter((entry) => entry.programId === selectedProgramId)} kind="actual" onClose={() => setActualAttendanceSheetOpen(false)} />}
      {absenteesOpen && role === "admin" && selectedProgram && <AbsenteesModal program={selectedProgram} confirmedAttendees={uniqueSelectedSummaries} attendeeDetails={selectedProgramAttendees} dailyAttendance={dailyAttendance.filter((entry) => entry.programId === selectedProgramId)} onClose={() => setAbsenteesOpen(false)} />}
      {attendanceOpen && selectedProgram && <AttendanceModal mode="confirm" program={selectedProgram} busy={attendeeSending} existingAttendees={existingAttendanceResponses} onClose={() => !attendeeSending && setAttendanceOpen(false)} onSubmit={submitAttendance} onDecline={submitAttendanceDecline} />}
      {cantAttendOpen && selectedProgram && <AttendanceModal mode="decline" program={selectedProgram} busy={attendeeSending} existingAttendees={existingAttendanceResponses} onClose={() => !attendeeSending && setCantAttendOpen(false)} onSubmit={submitAttendance} onDecline={submitAttendanceDecline} />}
      {dailyAttendanceOpen && selectedProgram && <DailyAttendanceModal program={selectedProgram} busy={dailyAttendanceSending} onClose={() => !dailyAttendanceSending && setDailyAttendanceOpen(false)} onSubmit={submitDailyAttendance} />}
      {dailyAttendanceConfirmation && <DailyAttendanceConfirmationModal record={dailyAttendanceConfirmation} onClose={() => setDailyAttendanceConfirmation(null)} />}
      {programModal !== null && <ProgramModal key={programModal === "new" ? "new" : programModal.id} program={programModal === "new" ? null : programModal} busy={busy} onClose={() => setProgramModal(null)} onSave={saveProgram} />}
      {contestModal !== null && <ContestModal key={contestModal === "new" ? `new-${selectedProgramId}` : contestModal.id} programs={programs} defaultProgramId={selectedProgramId} contest={contestModal === "new" ? null : contestModal} busy={busy} onClose={() => setContestModal(null)} onSave={saveContest} />}
      {roomModal !== null && <RoomModal key={roomModal === "new" ? `new-${selectedProgramId}` : roomModal.id} programId={selectedProgramId} room={roomModal === "new" ? null : roomModal} busy={busy} onClose={() => setRoomModal(null)} onSave={saveRoom} />}
      {deleteContestTarget && <ConfirmDialog title="Remove this contest entry?" copy={`“${deleteContestTarget.name}” and its criteria will be removed.`} confirmLabel="Remove contest" onCancel={() => setDeleteContestTarget(null)} onConfirm={() => removeContest(deleteContestTarget)} />}
      {deleteRoomTarget && <ConfirmDialog title="Remove this room?" copy={`Building ${deleteRoomTarget.building}, room ${deleteRoomTarget.roomNo} will be removed. Existing assignments for this program will be cleared.`} confirmLabel="Remove room" onCancel={() => setDeleteRoomTarget(null)} onConfirm={() => removeRoom(deleteRoomTarget)} />}
      {finalizeOpen && <ConfirmDialog title="Finalize room assignment?" copy={`This will assign attendees who opted in, were approved, and requested billeting to the available rooms by sex and capacity. ${unassignedCount ? `${unassignedCount} current attendee(s) are unassigned.` : "You can edit rooms and finalize again later."}`} confirmLabel={busy ? "Assigning…" : "Finalize assignments"} busy={busy} onCancel={() => !busy && setFinalizeOpen(false)} onConfirm={finalizeRoomAssignments} />}
      {logoutConfirmOpen && <ConfirmDialog title="Log out?" copy="Are you sure you want to log out of The Secretariat?" confirmLabel="Log out" className="logout-confirm-dialog" onCancel={() => setLogoutConfirmOpen(false)} onConfirm={logout} />}
      {toast && <div className={`toast toast-${toast.kind}`} role="status"><span className="toast-icon">{toast.kind === "success" ? <CheckCircle2 size={18} /> : <CircleHelp size={18} />}</span>{toast.text}<button type="button" onClick={() => setToast(null)} aria-label="Dismiss message"><X size={15} /></button></div>}
    </main>
  );
}

function NavButton({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  const label = typeof children === "string" ? children : undefined;
  return <button className={`nav-button ${active ? "nav-active" : ""}`} type="button" onClick={onClick} aria-label={label} title={label}>{icon}<span>{children}</span></button>;
}

function ProgramChooser({ programs, selectedId, onChange, attendanceFilter, onAttendanceFilterChange, showDeclinesFilter = false }: { programs: ProgramRecord[]; selectedId: string; onChange: (value: string) => void; attendanceFilter?: AttendanceFilter; onAttendanceFilterChange?: (value: AttendanceFilter) => void; showDeclinesFilter?: boolean }) {
  return <div className="program-chooser"><div className="chooser-label"><span><small>SHOWING ATTENDANCE FOR</small><strong>{programs.find((program) => program.id === selectedId)?.title ?? "No program selected"}</strong></span></div><div className="chooser-controls"><label className="select-shell"><select value={selectedId} onChange={(event) => onChange(event.target.value)} disabled={!programs.length}><option value="">Choose a program</option>{programs.map((program) => <option key={program.id} value={program.id}>{program.title}</option>)}</select><ChevronDown size={16} /></label>{onAttendanceFilterChange && <label className="select-shell"><select value={attendanceFilter ?? ""} onChange={(event) => onAttendanceFilterChange(event.target.value as AttendanceFilter)}><option value="">Please Select</option><option value="billeting">Billeting</option><option value="non-billeting">Non-billeting</option>{showDeclinesFilter && <option value="declined">Can&apos;t Attend</option>}</select><ChevronDown size={16} /></label>}</div></div>;
}

function StatsPanel({ counts, summaries, confirmedAttendees, attendeeMutationBusy, onEditAttendee, onDeleteAttendee, declines, programTitle, attendanceFilter = "", isAdmin, canViewAttendanceSheet, onApprovalChange, onViewConfirmationAttendanceSheet, onViewActualAttendanceSheet }: { counts: { confirmed: { male: number; female: number; total: number }; billeted: { male: number; female: number; total: number }; noBilleting: { male: number; female: number; total: number } }; summaries: AttendeeSummary[]; confirmedAttendees: AttendeeRecord[]; attendeeMutationBusy: boolean; onEditAttendee: (attendee: AttendeeRecord, values: AttendeeEditValues) => Promise<boolean>; onDeleteAttendee: (attendee: AttendeeRecord) => Promise<boolean>; declines: AttendanceDeclineRecord[]; programTitle: string; attendanceFilter?: AttendanceFilter; isAdmin: boolean; canViewAttendanceSheet: boolean; onApprovalChange: (id: string, approval: "Approved" | "Disapproved") => Promise<void>; onViewConfirmationAttendanceSheet: () => void; onViewActualAttendanceSheet: () => void }) {
  const [peopleListBilleting, setPeopleListBilleting] = useState<"confirmed" | "Yes" | "No" | null>(null);
  const [peopleListDeclinesOpen, setPeopleListDeclinesOpen] = useState(false);
  const [savingIds, setSavingIds] = useState<Set<string>>(() => new Set());
  const activeCard = attendanceFilter === "declined" && isAdmin
    ? "declined"
    : attendanceFilter === "billeting"
      ? "billeting"
      : attendanceFilter === "non-billeting"
        ? "non-billeting"
        : "confirmed";
  const purposeCounts = useMemo(() => declines.reduce((totals, entry) => {
    const purpose = entry.purpose.trim().toLocaleLowerCase();
    if (purpose === "leave form") totals.leave += 1;
    else if (purpose === "travel order") totals.travel += 1;
    else totals.other += 1;
    return totals;
  }, { leave: 0, travel: 0, other: 0 }), [declines]);
  const cards = [
    { id: "confirmed", label: "CONFIRMED ATTENDEES", details: counts.confirmed, color: "coral", icon: <UsersRound size={19} />, note: "Everyone coming together" },
    { id: "billeting", label: "WITH BILLETING", details: counts.billeted, color: "plum", icon: <DoorOpen size={19} />, note: "A room for the night" },
    { id: "non-billeting", label: "WITHOUT BILLETING", details: counts.noBilleting, color: "amber", icon: <Flower2 size={19} />, note: "Making their own way" },
    ...(isAdmin ? [{ id: "declined", label: "CAN'T ATTEND", details: { male: 0, female: 0, total: declines.length }, color: "plum", icon: <CircleHelp size={19} />, note: "Unable to attend" }] : []),
  ];
  async function changeApproval(id: string, approval: "Approved" | "Disapproved") {
    setSavingIds((previous) => new Set(previous).add(id));
    try { await onApprovalChange(id, approval); }
    finally { setSavingIds((previous) => { const next = new Set(previous); next.delete(id); return next; }); }
  }
  return <>
    <section className="stats-section"><div className="section-heading"><div><span className="eyebrow"><span className="eyebrow-line" /> ATTENDEE SUMMARY</span><h2>Attendance overview.</h2><p>{programTitle}</p></div>{canViewAttendanceSheet && <div className="attendance-sheet-actions"><button type="button" className="attendee-view-button" onClick={onViewConfirmationAttendanceSheet}>Confirmation Attendance</button><button type="button" className="attendee-view-button actual-attendance-sheet-button" onClick={onViewActualAttendanceSheet}>Actual Attendance Sheet</button></div>}</div><div className={"stats-grid" + (isAdmin ? " stats-grid-with-declines" : "")}>{cards.map((card) => {
      const isDeclineCard = card.id === "declined";
      const listFilter = card.id === "confirmed" ? "confirmed" : card.id === "billeting" ? "Yes" : "No";
      return <article key={card.label} className={"clay-card stat-card stat-" + card.color + (isDeclineCard ? " stat-declined" : "") + (card.id === activeCard ? " stat-card-mobile-active" : "")}><div className="stat-top"><span className="stat-icon">{card.icon}</span><span className="stat-label"><button type="button" className="stat-label-button" aria-haspopup="dialog" aria-label={isDeclineCard ? "View can’t attend list" : "View " + card.label.toLocaleLowerCase() + " list"} onClick={() => isDeclineCard ? setPeopleListDeclinesOpen(true) : setPeopleListBilleting(listFilter)}>{card.label}</button></span></div><div className="stat-main"><strong>{card.details.total}</strong>{card.id === "confirmed" && <span className="stat-count-total">/ {EXPECTED_CONFIRMATIONS}</span>}<span className="stat-unit">people</span></div><div className="stat-divider" />{isDeclineCard ? <div className="stat-purpose-counts"><div><span>Leave Form</span><strong>{purposeCounts.leave}</strong></div><div><span>Travel Order</span><strong>{purposeCounts.travel}</strong></div><div><span>Others</span><strong>{purposeCounts.other}</strong></div></div> : <div className="gender-counts"><div><span className="gender-label"><i className="gender-dot male-dot" />Male</span><strong>{card.details.male}</strong></div><div><span className="gender-label"><i className="gender-dot female-dot" />Female</span><strong>{card.details.female}</strong></div></div>}<p className="stat-note">{card.note}</p></article>;
    })}</div></section>
    {peopleListBilleting && <BilletingPeopleModal billeting={peopleListBilleting} attendees={summaries} confirmedAttendees={confirmedAttendees} attendeeMutationBusy={attendeeMutationBusy} onEditAttendee={onEditAttendee} onDeleteAttendee={onDeleteAttendee} isAdmin={isAdmin} savingIds={savingIds} onApprovalChange={changeApproval} onClose={() => setPeopleListBilleting(null)} />}
    {peopleListDeclinesOpen && isAdmin && <AttendanceDeclinesPeopleModal declines={declines} onClose={() => setPeopleListDeclinesOpen(false)} />}
  </>;
}

function BilletingPeopleModal({ billeting, attendees, confirmedAttendees, attendeeMutationBusy, onEditAttendee, onDeleteAttendee, isAdmin, savingIds, onApprovalChange, onClose }: { billeting: "confirmed" | "Yes" | "No"; attendees: AttendeeSummary[]; confirmedAttendees: AttendeeRecord[]; attendeeMutationBusy: boolean; onEditAttendee: (attendee: AttendeeRecord, values: AttendeeEditValues) => Promise<boolean>; onDeleteAttendee: (attendee: AttendeeRecord) => Promise<boolean>; isAdmin: boolean; savingIds: Set<string>; onApprovalChange: (id: string, approval: "Approved" | "Disapproved") => Promise<void>; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const [officeFilter, setOfficeFilter] = useState("");
  const [editTarget, setEditTarget] = useState<AttendeeRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AttendeeRecord | null>(null);
  const [raffleOpen, setRaffleOpen] = useState(false);
  const uniqueSummaries = useMemo(() => uniqueAttendeeSummaries(attendees), [attendees]);
  const uniqueConfirmedAttendees = useMemo(() => uniqueAttendeeRecords(confirmedAttendees), [confirmedAttendees]);
  const people = useMemo(() => uniqueSummaries.filter((person) => billeting === "confirmed" || person.billeting === billeting)
    .sort((a, b) => a.name.localeCompare(b.name)), [uniqueSummaries, billeting]);
  const offices = useMemo(() => [...new Set(people.map((person) => person.office?.trim() || "Office not listed"))]
    .sort((a, b) => a.localeCompare(b)), [people]);
  const masterlistPeople = useMemo(() => isAdmin
    ? uniqueConfirmedAttendees.map((person) => ({
      id: person.id,
      name: displayName(person),
      firstName: person.firstName.trim(),
      lastName: person.lastName.trim(),
      position: person.position?.trim() || person.designation?.trim() || "",
      office: person.office?.trim() || "Office not listed",
    }))
    : uniqueSummaries.map((person) => ({
      id: person.id,
      name: person.name,
      firstName: summaryNameIdentity(person)?.firstName ?? "",
      lastName: summaryNameIdentity(person)?.lastName ?? "",
      position: person.position?.trim() || "",
      office: person.office?.trim() || "Office not listed",
    })), [isAdmin, uniqueConfirmedAttendees, uniqueSummaries]);
  const masterlistOffices = useMemo(() => [...new Set(masterlistPeople.map((person) => person.office))]
    .sort((a, b) => a.localeCompare(b)), [masterlistPeople]);
  const officeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    people.forEach((person) => {
      const office = person.office?.trim() || "Office not listed";
      counts.set(office, (counts.get(office) ?? 0) + 1);
    });
    return [...counts.entries()].sort(([left], [right]) => left.localeCompare(right));
  }, [people]);
  const filteredPeople = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase();
    return people.filter((person) => {
      const office = person.office?.trim() || "Office not listed";
      const matchesOffice = !officeFilter || office === officeFilter;
      const matchesSearch = !normalizedSearch || `${person.name} ${office}`.toLocaleLowerCase().includes(normalizedSearch);
      return matchesOffice && matchesSearch;
    });
  }, [people, officeFilter, search]);
  const filteredConfirmedAttendees = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase();
    return masterlistPeople.filter((person) => {
      const matchesOffice = !officeFilter || person.office === officeFilter;
      const searchableText = isAdmin ? `${person.name} ${person.position} ${person.office}` : `${person.name} ${person.office}`;
      const matchesSearch = !normalizedSearch || searchableText.toLocaleLowerCase().includes(normalizedSearch);
      return matchesOffice && matchesSearch;
    }).sort((a, b) => a.office.localeCompare(b.office, "en", { sensitivity: "base" })
      || a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  }, [isAdmin, masterlistPeople, officeFilter, search]);
  const title = billeting === "confirmed" ? "Confirmed attendees" : billeting === "Yes" ? "With billeting" : "Without billeting";

  return <>
  <ModalFrame title={title} eyebrow="ATTENDEE LIST" onClose={onClose} closeOnEscape={!editTarget && !deleteTarget && !raffleOpen} className={billeting === "confirmed" ? "billeting-people-modal confirmed-attendees-fullscreen" : "billeting-people-modal"}>
    <div className={`billeting-people-content${billeting === "confirmed" ? " confirmed-attendees-content" : ""}`}>
      {isAdmin && billeting === "Yes" && <p className="billeting-approval-note">Only attendees who opted in and requested billeting can be approved for automated room assignment.</p>}
      {billeting === "confirmed" ? <>
        <div className="confirmed-attendees-layout">
          <section className="confirmed-office-panel" aria-label="Confirmed attendees by office">
            <div className="confirmed-panel-heading"><div><h3>Confirmed attendees</h3><p>{people.length} {people.length === 1 ? "attendee" : "attendees"}</p></div>{officeFilter && <button type="button" className="masterlist-clear-filter" onClick={() => setOfficeFilter("")}>Clear office filter</button>}</div>
            {officeCounts.length ? <div className="confirmed-office-table-wrap"><table className="confirmed-office-table"><thead><tr><th scope="col">Office</th><th scope="col">No. of Confirmed Attendees</th></tr></thead><tbody>{officeCounts.map(([office, count]) => <tr key={office}><td><button className={officeFilter === office ? "office-filter-active" : ""} type="button" onClick={() => setOfficeFilter(officeFilter === office ? "" : office)}>{office}</button></td><td>{count}</td></tr>)}</tbody><tfoot><tr><th scope="row">Total</th><td>{people.length}</td></tr></tfoot></table></div> : <div className="billeting-people-empty"><UsersRound size={20} /><strong>No confirmed attendees yet.</strong></div>}
          </section>
          <section className="attendee-masterlist-panel" aria-label="Confirmed attendee masterlist">
            <div className="masterlist-heading"><div><h3>Masterlist</h3></div>{isAdmin && <button type="button" className="button button-primary masterlist-raffle-button" onClick={() => setRaffleOpen(true)} disabled={!masterlistPeople.length}><RotateCw size={15} /> Raffle</button>}</div>
            <div className="masterlist-controls">
              <label className="field"><span>Search masterlist</span><div className="billeting-search-wrap"><Search size={16} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={isAdmin ? "Name, position, or office" : "Name or office"} /></div></label>
              <label className="field"><span>Office</span><select value={officeFilter} onChange={(event) => setOfficeFilter(event.target.value)}><option value="">All offices</option>{masterlistOffices.map((office) => <option key={office} value={office}>{office}</option>)}</select></label>
            </div>
            <div className="attendee-masterlist-table-wrap">
              <table className={`attendee-masterlist-table${isAdmin ? "" : " attendee-masterlist-table-readonly"}`}><thead><tr><th scope="col">Name</th>{isAdmin && <th scope="col">Position</th>}<th scope="col">Office</th>{isAdmin && <th scope="col" className="masterlist-actions-heading">Actions</th>}</tr></thead><tbody>
                {filteredConfirmedAttendees.map((person) => <tr key={person.id}><td>{person.name}</td>{isAdmin && <td>{person.position || "—"}</td>}<td>{person.office}</td>{isAdmin && (() => {
                  const attendee = uniqueConfirmedAttendees.find((entry) => entry.id === person.id);
                  return attendee ? <td><div className="masterlist-row-actions"><button type="button" className="masterlist-icon-button" aria-label={`Edit ${person.name}`} title="Edit attendee" onClick={() => setEditTarget(attendee)}><Edit3 size={16} /></button><button type="button" className="masterlist-icon-button masterlist-delete-button" aria-label={`Delete ${person.name}`} title="Delete attendee" onClick={() => setDeleteTarget(attendee)}><Trash2 size={16} /></button></div></td> : <td />;
                })()}</tr>)}
                {!filteredConfirmedAttendees.length && <tr><td colSpan={isAdmin ? 4 : 2} className="masterlist-empty">{masterlistPeople.length ? "No attendees match these filters." : "No attendee details are available."}</td></tr>}
              </tbody></table>
            </div>
          </section>
        </div>
      </> : <>
        <div className="billeting-people-controls">
          <label className="field"><span>Search people</span><div className="billeting-search-wrap"><Search size={16} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name or office" autoFocus /></div></label>
          <label className="field"><span>Office</span><select value={officeFilter} onChange={(event) => setOfficeFilter(event.target.value)}><option value="">All offices</option>{offices.map((office) => <option key={office} value={office}>{office}</option>)}</select></label>
        </div>
        <div className="billeting-people-count" aria-live="polite">{filteredPeople.length} {filteredPeople.length === 1 ? "person" : "people"}</div>
        {filteredPeople.length ? <ul className="billeting-people-list">{filteredPeople.map((person) => {
          const canBeApproved = person.billeting === "Yes" && person.includeInRoomAssignment === true;
          const approvalValue = canBeApproved ? person.roomAssignmentApproval === "Approved" ? "Approved" : person.roomAssignmentApproval === "Disapproved" ? "Disapproved" : "" : "Disapproved";
          return <li key={person.id}><div className="billeting-person-copy"><strong>{person.name}</strong><span>{person.office?.trim() || "Office not listed"}</span></div><div className="billeting-person-actions"><span className={`billeting-person-sex ${person.sexAtBirth.toLowerCase()}`}>{person.sexAtBirth}</span>{isAdmin && billeting === "Yes" && <div className="billeting-approval-control"><select aria-label={`Room assignment approval for ${person.name}`} value={approvalValue} disabled={!canBeApproved || savingIds.has(person.id)} onChange={(event) => { if (event.target.value === "Approved" || event.target.value === "Disapproved") void onApprovalChange(person.id, event.target.value); }}><option value="" disabled>Select status</option><option value="Approved">Approved</option><option value="Disapproved">Disapproved</option></select>{!canBeApproved && <small>{person.includeInRoomAssignment ? "Billeting not requested" : "Not opted in"}</small>}</div>}</div></li>;
        })}</ul> : <div className="billeting-people-empty"><UsersRound size={20} /><strong>{people.length ? "No people match these filters." : "No attendees in this group yet."}</strong></div>}
      </>}
    </div>
  </ModalFrame>
  {raffleOpen && isAdmin && <RaffleModal participants={masterlistPeople} onClose={() => setRaffleOpen(false)} />}
  {editTarget && <AttendeeEditModal key={editTarget.id} attendee={editTarget} busy={attendeeMutationBusy} onClose={() => !attendeeMutationBusy && setEditTarget(null)} onSave={async (values) => { const saved = await onEditAttendee(editTarget, values); if (saved) setEditTarget(null); return saved; }} />}
  {deleteTarget && <ConfirmDialog title="Delete confirmed attendee?" copy={`Delete ${displayName(deleteTarget)} from this program? Their confirmation, actual attendance records, and room assignment will also be removed.`} confirmLabel="Delete attendee" busy={attendeeMutationBusy} className="delete-attendee-confirm" onCancel={() => !attendeeMutationBusy && setDeleteTarget(null)} onConfirm={() => { void onDeleteAttendee(deleteTarget).then((deleted) => { if (deleted) setDeleteTarget(null); }); }} />}
  </>;
}

function RaffleModal({ participants, onClose }: { participants: RafflePerson[]; onClose: () => void }) {
  const uniqueParticipants = useMemo(() => {
    const seen = new Set<string>();
    return participants.filter((person) => {
      const key = attendeeNameKey(person.firstName, person.lastName);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [participants]);
  const [entries, setEntries] = useState<RafflePerson[]>(uniqueParticipants);
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<RafflePerson | null>(null);
  const rotationRef = useRef(0);
  const pendingWinner = useRef<RafflePerson | null>(null);
  const colors = ["#fff", "#fbf7f5", "#fffdfa", "#f8f4f1", "#fff8f5", "#fdfaf7", "#f8f6f4", "#fff"];
  const labelNames = entries.length <= 18;
  const center = 250;
  const radius = 232;
  const sliceAngle = entries.length ? 360 / entries.length : 360;

  function spin() {
    if (spinning || !entries.length) return;
    const random = new Uint32Array(1);
    window.crypto.getRandomValues(random);
    const winnerIndex = random[0] % entries.length;
    const selected = entries[winnerIndex];
    const centerAngle = -90 + (winnerIndex + 0.5) * sliceAngle;
    const desiredAngle = ((-90 - centerAngle) % 360 + 360) % 360;
    const currentAngle = ((rotationRef.current % 360) + 360) % 360;
    const alignment = (desiredAngle - currentAngle + 360) % 360;
    const nextRotation = rotationRef.current + 360 * 6 + alignment;
    pendingWinner.current = selected;
    rotationRef.current = nextRotation;
    setSpinning(true);
    setRotation(nextRotation);
  }

  function finishSpin(event: React.TransitionEvent<SVGSVGElement>) {
    if (event.propertyName !== "transform" || !pendingWinner.current) return;
    const selected = pendingWinner.current;
    pendingWinner.current = null;
    const selectedKey = attendeeNameKey(selected.firstName, selected.lastName);
    setEntries((current) => current.filter((person) => attendeeNameKey(person.firstName, person.lastName) !== selectedKey));
    setSpinning(false);
    setWinner(selected);
  }

  return <>
    <ModalFrame title="Raffle" eyebrow="MASTERLIST DRAW" onClose={onClose} closeOnEscape={!winner} className="raffle-modal-fullscreen">
      <div className="raffle-content">
        <div className="raffle-wheel-column">
          <div className="raffle-wheel-caption"><span className="eyebrow">{entries.length} {entries.length === 1 ? "NAME" : "NAMES"} REMAINING</span><p>{entries.length ? "Every spin selects one unique first and last name." : "Everyone in this raffle has won."}</p></div>
          <div className="raffle-wheel-stage">
            <span className="raffle-pointer" aria-hidden="true" />
            <svg className={`raffle-wheel${spinning ? " raffle-wheel-spinning" : ""}`} viewBox="0 0 500 500" role="img" aria-label={`Raffle wheel with ${entries.length} names`} style={{ transform: `rotate(${rotation}deg)` }} onTransitionEnd={finishSpin}>
              <circle cx={center} cy={center} r="247" fill="#fff" stroke="#e9dfdc" strokeWidth="2" />
              {entries.map((person, index) => {
                const startAngle = -90 + index * sliceAngle;
                const endAngle = startAngle + sliceAngle;
                const middleAngle = startAngle + sliceAngle / 2;
                return <g key={`${person.id}-${attendeeNameKey(person.firstName, person.lastName)}`}>
                  <path d={raffleSlicePath(center, center, radius, startAngle, endAngle)} fill={colors[index % colors.length]} stroke="#b05c68" strokeOpacity=".58" strokeWidth={entries.length > 80 ? 0.65 : 1.2}><title>{person.name}</title></path>
                  {labelNames && <text className="raffle-wheel-label" x={center} y="81" textAnchor="middle" transform={`rotate(${middleAngle + 90} ${center} ${center})`}>{person.name}</text>}
                </g>;
              })}
              <circle cx={center} cy={center} r="34" fill="#fff" stroke="#e8dddd" strokeWidth="2" />
            </svg>
            <span className="raffle-wheel-center" aria-hidden="true"><Image src="/colored-logo.png" alt="" width={34} height={34} /></span>
          </div>
          <button className="button button-primary raffle-spin-button" type="button" onClick={spin} disabled={spinning || !entries.length}><RotateCw size={18} className={spinning ? "raffle-spin-icon" : ""} />{spinning ? "Spinning…" : "Click to Spin"}</button>
        </div>
        <aside className="raffle-entries-panel" aria-label="Names remaining in the raffle">
          <div className="raffle-entries-heading"><div><span className="eyebrow">DRAW POOL</span><h3>Names in raffle</h3></div><span className="raffle-entry-count">{entries.length}</span></div>
          {entries.length ? <ol className="raffle-entry-list">{entries.map((person) => <li key={person.id}>{person.name}</li>)}</ol> : <div className="raffle-empty-pool"><Trophy size={22} /><strong>All names have been drawn.</strong><span>Close the raffle to reset the pool.</span></div>}
        </aside>
      </div>
    </ModalFrame>
    {winner && <ModalFrame title="Congratulations!" eyebrow="RAFFLE WINNER" onClose={() => setWinner(null)} className="raffle-winner-modal"><div className="raffle-winner-content"><span className="raffle-winner-icon"><Trophy size={27} /></span><p>The selected winner is</p><h3>{winner.name}</h3><button type="button" className="button button-primary" onClick={() => setWinner(null)}>Continue raffle <ArrowRight size={16} /></button></div></ModalFrame>}
  </>;
}

function AttendeeEditModal({ attendee, busy, onClose, onSave }: { attendee: AttendeeRecord; busy: boolean; onClose: () => void; onSave: (values: AttendeeEditValues) => Promise<boolean> }) {
  const [values, setValues] = useState<AttendeeEditValues>({
    firstName: attendee.firstName, middleName: attendee.middleName, lastName: attendee.lastName,
    suffix: attendee.suffix, position: attendee.position || attendee.designation || "", office: attendee.office,
  });
  const setField = <K extends keyof AttendeeEditValues>(key: K, value: AttendeeEditValues[K]) => setValues((current) => ({ ...current, [key]: value }));
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); await onSave(values); }
  return <ModalFrame title="Edit attendee" eyebrow="ATTENDEE DETAILS" onClose={onClose} className="attendee-edit-modal">
    <form className="modal-form" onSubmit={submit}>
      <div className="form-grid form-grid-two"><Field label="First name"><input autoComplete="given-name" value={values.firstName} onChange={(event) => setField("firstName", event.target.value)} required /></Field><Field label="Middle name" optional><input autoComplete="additional-name" value={values.middleName} onChange={(event) => setField("middleName", event.target.value)} /></Field></div>
      <div className="form-grid form-grid-two"><Field label="Last name"><input autoComplete="family-name" value={values.lastName} onChange={(event) => setField("lastName", event.target.value)} required /></Field><Field label="Suffix" optional><select value={values.suffix} onChange={(event) => setField("suffix", event.target.value)}><option value="">None</option>{suffixes.map((suffix) => <option key={suffix} value={suffix}>{suffix}</option>)}</select></Field></div>
      <Field label="Position"><input value={values.position} onChange={(event) => setField("position", event.target.value)} /></Field>
      <Field label="Office"><input value={values.office} onChange={(event) => setField("office", event.target.value)} required /></Field>
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? "Saving..." : "Save changes"}<ArrowRight size={16} /></button></div>
    </form>
  </ModalFrame>;
}

function AttendanceDeclinesPeopleModal({ declines, onClose }: { declines: AttendanceDeclineRecord[]; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const people = useMemo(() => uniqueAttendeeRecords(declines).sort((a, b) => a.name.localeCompare(b.name)), [declines]);
  const filteredPeople = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase();
    return people.filter((person) => !normalizedSearch || `${person.name} ${person.purpose}`.toLocaleLowerCase().includes(normalizedSearch));
  }, [people, search]);

  return <ModalFrame title="Can&apos;t Attend" eyebrow="ATTENDEE LIST" onClose={onClose} className="billeting-people-modal">
    <div className="billeting-people-content">
      <div className="billeting-people-controls">
        <label className="field"><span>Search responses</span><div className="billeting-search-wrap"><Search size={16} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name or reason" autoFocus /></div></label>
      </div>
      <div className="billeting-people-count" aria-live="polite">{filteredPeople.length} {filteredPeople.length === 1 ? "person" : "people"}</div>
      {filteredPeople.length ? <ul className="billeting-people-list">{filteredPeople.map((person) => <li key={person.id}><div className="billeting-person-copy"><strong>{person.name}</strong></div><div className="billeting-person-actions"><span className="billeting-person-purpose">{person.purpose}</span></div></li>)}</ul> : <div className="billeting-people-empty"><UsersRound size={20} /><strong>{people.length ? "No responses match this search." : "No one has submitted a can't attend response yet."}</strong></div>}
    </div>
  </ModalFrame>;
}

function AttendanceModal({ mode, program, busy, existingAttendees, onClose, onSubmit, onDecline }: { mode: "confirm" | "decline"; program: ProgramRecord; busy: boolean; existingAttendees: AttendeeNameSummary[]; onClose: () => void; onSubmit: (values: AttendeeFormValues) => Promise<void>; onDecline: (values: AttendanceDeclineValues, purpose: string) => Promise<void> }) {
  const [values, setValues] = useState(emptyAttendee);
  const [customOffice, setCustomOffice] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [duplicateName, setDuplicateName] = useState(false);
  const [purposeOption, setPurposeOption] = useState("");
  const [customPurpose, setCustomPurpose] = useState("");
  const [purposeError, setPurposeError] = useState("");
  const [roomAssignmentConfirmOpen, setRoomAssignmentConfirmOpen] = useState(false);
  const setField = <K extends keyof AttendeeFormValues>(key: K, value: AttendeeFormValues[K]) => setValues((previous) => ({ ...previous, [key]: value }));
  function reviewForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "decline" && purposeOption === "Others" && (customPurpose.trim().length < 5 || customPurpose.trim().length > 240)) {
      setPurposeError("Enter a clear reason between 5 and 240 characters.");
      return;
    }
    setDuplicateName(hasDuplicateAttendee(existingAttendees, values.firstName, values.lastName));
    setReviewing(true);
  }
  return <>
    <ModalFrame title={reviewing ? "Please check your details." : mode === "decline" ? "Let us know you can't attend." : "Confirm your attendance."} eyebrow={reviewing ? "ONE LAST LOOK" : mode === "decline" ? "ATTENDANCE RESPONSE" : "WE'RE SAVING YOU A SEAT"} className="attendance-modal" onClose={roomAssignmentConfirmOpen ? () => setRoomAssignmentConfirmOpen(false) : onClose}>
      {!reviewing ? <form onSubmit={reviewForm} className="modal-form">
        <div className="form-event-line"><span><CalendarDays size={15} /> {program.title}</span><span>{eventRange(program)}</span></div>
        <div className="form-section-title"><span>01</span><strong>Your name</strong></div>
        <div className="form-grid form-grid-name">
          <Field label="First name"><input autoComplete="given-name" value={values.firstName} onChange={(event) => setField("firstName", event.target.value)} required /></Field>
          <Field label="Middle name" optional><input autoComplete="additional-name" value={values.middleName} onChange={(event) => setField("middleName", event.target.value)} /></Field>
          <Field label="Last name"><input autoComplete="family-name" value={values.lastName} onChange={(event) => setField("lastName", event.target.value)} required /></Field>
          <Field label="Suffix" optional><select value={values.suffix} onChange={(event) => setField("suffix", event.target.value)}><option value="">Select suffix</option>{suffixes.map((suffix) => <option key={suffix}>{suffix}</option>)}</select></Field>
        </div>
        {mode === "confirm" ? <>
          <div className="form-section-title"><span>02</span><strong>Work and personal details</strong></div>
          <div className="form-grid form-grid-four form-grid-personal">
            <Field label="Designation"><input value={values.designation} onChange={(event) => setField("designation", event.target.value)} required /></Field>
            <div className="office-field"><Field label="Office">{customOffice ? <input value={values.office} onChange={(event) => setField("office", event.target.value)} placeholder="Enter your office" required /> : <select value={values.office} onChange={(event) => { if (event.target.value === OTHER_OFFICE_OPTION) { setCustomOffice(true); setField("office", ""); } else setField("office", event.target.value); }} required><option value="">Select office</option>{officeOptions.map((office) => <option key={office} value={office}>{office}</option>)}<option value={OTHER_OFFICE_OPTION}>Others</option></select>}</Field>{customOffice && <button type="button" className="office-field-reset" onClick={() => { setCustomOffice(false); setField("office", ""); }}>Choose from the list</button>}</div>
            <Field label="Gender"><select value={values.gender} onChange={(event) => setField("gender", event.target.value as AttendeeFormValues["gender"])} required><option value="">Select gender</option><option>Male</option><option>Female</option></select></Field>
            <Field label="LGBTQIA+"><select value={values.lgbtqia} onChange={(event) => setField("lgbtqia", event.target.value as AttendeeFormValues["lgbtqia"])} required><option value="">Select an option</option><option>No</option><option>Yes</option></select></Field>
          </div>
          <div className="form-grid form-grid-four">
            <Field label="Birthdate"><input type="date" value={values.birthdate} onChange={(event) => setField("birthdate", event.target.value)} required /></Field>
            <Field label="Indigenous People"><select value={values.indigenous} onChange={(event) => { setField("indigenous", event.target.value as AttendeeFormValues["indigenous"]); if (event.target.value !== "Yes") setField("tribe", ""); }} required><option value="">Select an option</option><option>No</option><option>Yes</option></select></Field>
            {values.indigenous === "Yes" && <Field label="Name of Tribe"><input value={values.tribe} onChange={(event) => setField("tribe", event.target.value)} required /></Field>}
            <Field label="PWD"><select value={values.pwd} onChange={(event) => setField("pwd", event.target.value as AttendeeFormValues["pwd"])} required><option value="">Select an option</option><option>No</option><option>Yes</option></select></Field>
            <Field label="Solo Parent"><select value={values.soloParent} onChange={(event) => setField("soloParent", event.target.value as AttendeeFormValues["soloParent"])} required><option value="">Select an option</option><option>No</option><option>Yes</option></select></Field>
          </div>
          <div className="form-grid form-grid-four form-grid-contact">
            <Field label="Email"><input type="email" autoComplete="email" value={values.email} onChange={(event) => setField("email", event.target.value)} required /></Field>
            <Field label="Contact No."><input type="tel" autoComplete="tel" value={values.contactNo} onChange={(event) => setField("contactNo", event.target.value)} required /></Field>
            <div className="attendee-allergy-field">
              <Field label="Food Allergy"><select value={values.hasAllergy} onChange={(event) => { setField("hasAllergy", event.target.value as AttendeeFormValues["hasAllergy"]); if (event.target.value !== "Yes") setField("foodAllergy", ""); }} required><option value="">Select an option</option><option>No</option><option>Yes</option></select></Field>
              {values.hasAllergy === "Yes" && <Field label="Specify Food Allergy"><input value={values.foodAllergy} onChange={(event) => setField("foodAllergy", event.target.value)} required /></Field>}
            </div>
            <Field label="Billeting"><select value={values.billeting} onChange={(event) => { setField("billeting", event.target.value as AttendeeFormValues["billeting"]); if (event.target.value !== "Yes") setField("includeInRoomAssignment", false); }} required><option value="">Select an option</option><option>Yes</option><option>No</option></select></Field>
          </div>
        </> : <div className="form-grid form-grid-purpose">
          <div className="purpose-field">
            {purposeOption === "Others" ? <>
              <Field label="Reason"><input autoFocus aria-describedby="attendance-purpose-hint" value={customPurpose} onChange={(event) => { setCustomPurpose(event.target.value); setPurposeError(""); }} placeholder="Enter a clear reason" minLength={5} maxLength={240} required /></Field>
              <small id="attendance-purpose-hint" className="purpose-hint">Enter a clear reason between 5 and 240 characters.</small>
              <button type="button" className="office-field-reset" onClick={() => { setPurposeOption(""); setCustomPurpose(""); setPurposeError(""); }}>Choose a listed reason</button>
            </> : <Field label="Reason"><select value={purposeOption} onChange={(event) => { setPurposeOption(event.target.value); setPurposeError(""); }} required><option value="">Select a reason</option><option>Leave Form</option><option>Travel Order</option><option>Others</option></select></Field>}
            {purposeError && <p className="purpose-error" role="alert">{purposeError}</p>}
          </div>
        </div>}
        {mode === "confirm" && <label className="room-assignment-checkbox"><input type="checkbox" checked={values.includeInRoomAssignment} disabled={values.billeting !== "Yes"} onChange={(event) => { if (event.target.checked) setRoomAssignmentConfirmOpen(true); else setField("includeInRoomAssignment", false); }} /><span><strong>Automatic Room Assignment</strong></span></label>}
        <p className="form-privacy"><CheckCircle2 size={15} /> Your details are visible to Secretariat administrators.</p>
        <div className="modal-actions"><button type="button" className="button button-quiet" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? "Recording…" : <>Review details <ArrowRight size={16} /></>}</button></div>
      </form> : <div className="attendance-review">
        <div className="attendance-review-grid">
          {mode === "decline" ? <>
            <div><span>NAME</span><strong>{displayName(values)}</strong></div>
            <div><span>REASON</span><strong>{purposeOption === "Others" ? customPurpose.trim() : purposeOption}</strong></div>
          </> : <>
            <div><span>NAME</span><strong>{displayName(values)}</strong></div>
            <div><span>OFFICE</span><strong>{values.office}</strong></div>
            <div><span>DESIGNATION</span><strong>{values.designation}</strong></div>
            <div><span>GENDER</span><strong>{values.gender}</strong></div>
            <div><span>LGBTQIA+</span><strong>{values.lgbtqia}</strong></div>
            <div><span>BIRTHDATE</span><strong>{dateLabel(values.birthdate)}</strong></div>
            <div><span>INDIGENOUS PEOPLE</span><strong>{values.indigenous}{values.indigenous === "Yes" ? ` — ${values.tribe}` : ""}</strong></div>
            <div><span>PWD</span><strong>{values.pwd}</strong></div>
            <div><span>SOLO PARENT</span><strong>{values.soloParent}</strong></div>
            <div><span>EMAIL</span><strong>{values.email}</strong></div>
            <div><span>CONTACT NO.</span><strong>{values.contactNo}</strong></div>
            <div><span>FOOD ALLERGY</span><strong>{values.hasAllergy === "Yes" ? values.foodAllergy : "No"}</strong></div>
            <div><span>BILLETING</span><strong>{values.billeting}</strong></div>
            <div><span>AUTOMATIC ROOM ASSIGNMENT</span><strong>{values.includeInRoomAssignment ? "Yes" : "No"}</strong></div>
          </>}
        </div>
        {duplicateName && <p className="duplicate-attendee-warning">A response for this first and last name already exists for this program. You can submit only one response.</p>}
        <div className="modal-actions">
          <button type="button" className="button button-quiet" disabled={busy} onClick={() => setReviewing(false)}>Go back</button>
          <button type="button" className="button button-primary" disabled={busy || duplicateName} onClick={() => { if (duplicateName) return; if (mode === "decline") void onDecline(values, purposeOption === "Others" ? customPurpose : purposeOption); else void onSubmit(values); }}>{busy ? "Submitting…" : mode === "decline" ? <>Submit Can&apos;t Attend response <Check size={16} /></> : <>Confirm attendance <Check size={16} /></>}</button>
        </div>
      </div>}
    </ModalFrame>
    {roomAssignmentConfirmOpen && <ConfirmDialog title="Join the automated room assignment?" copy="If you agree, the Secretariat can consider your details for room assignment when you request billeting." confirmLabel="I agree" onCancel={() => setRoomAssignmentConfirmOpen(false)} onConfirm={() => { setField("includeInRoomAssignment", true); setRoomAssignmentConfirmOpen(false); }} />}
  </>;
}

function Field({ label, optional, children }: { label: string; optional?: boolean; children: React.ReactNode }) {
  return <label className="field"><span>{label}{optional && <small>OPTIONAL</small>}</span>{children}</label>;
}

function AttendanceSheetView({ program, confirmedAttendees, attendeeDetails, dailyAttendance = [], kind = "confirmation", onClose }: { program: ProgramRecord; confirmedAttendees: AttendeeSummary[]; attendeeDetails: AttendeeRecord[]; dailyAttendance?: DailyAttendanceRecord[]; kind?: "confirmation" | "actual"; onClose: () => void }) {
  const days = attendanceDays(program);
  const [selectedDate, setSelectedDate] = useState(days[0] ?? "");
  const activeDate = days.includes(selectedDate) ? selectedDate : days[0] ?? "";
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  useEffect(() => { setPortalTarget(document.body); }, []);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const records = kind === "actual"
    ? actualAttendanceSheetRows(dailyAttendance.filter((entry) => recordAttendanceDate(entry) === activeDate))
    : confirmationSheetRows(confirmedAttendees, attendeeDetails);
  const sortedRecords = [...records].sort((a, b) => a.office.localeCompare(b.office, undefined, { sensitivity: "base", numeric: true })
    || a.lastName.localeCompare(b.lastName, undefined, { sensitivity: "base" })
    || a.firstName.localeCompare(b.firstName, undefined, { sensitivity: "base" }));
  const rowsPerPage = 30;
  const pageCount = Math.max(1, Math.ceil(sortedRecords.length / rowsPerPage));
  const sheetDate = kind === "actual" ? (activeDate ? dateLabel(activeDate, { month: "long", day: "numeric", year: "numeric" }) : "Date to be announced") : eventRange(program);
  const referenceDate = kind === "actual" ? activeDate : program.dateFrom;
  const columnWidths = ["3.38%", "10.18%", "8.25%", "8.68%", "1.94%", "1.94%", "6.82%", "8.25%", "2.66%", "2.65%", "3.87%", "2.94%", "4.37%", "1.87%", "4.52%", "4.73%", "3.08%", "4.73%", "4.80%", "4.88%", "5.45%"];
  const sheetTitle = kind === "actual" ? "Actual Attendance Sheet" : "Confirmation Attendance";
  const countLabel = kind === "actual" ? `${records.length} check-ins` : `${records.length} confirmed attendees`;
  const view = <section className="attendance-sheet-view" aria-label={sheetTitle}>
    <header className="attendance-sheet-toolbar">
      <button type="button" className="attendance-sheet-back" onClick={onClose} aria-label="Close attendance sheet"><ArrowLeft size={18} /> <span>Back</span></button>
      <div className="attendance-sheet-toolbar-title"><span>ATTENDANCE</span><h1>{sheetTitle}</h1><p>{program.title} · {countLabel}</p></div>
      <div className="attendance-sheet-toolbar-actions">
        {kind === "actual" && <label className="field attendance-sheet-date"><span>Attendance date</span><select value={activeDate} onChange={(event) => setSelectedDate(event.target.value)} disabled={!days.length}>{days.length ? days.map((date) => <option key={date} value={date}>{dateLabel(date)}</option>) : <option value="">No program dates set</option>}</select></label>}
        <button type="button" className="button button-primary attendance-sheet-print-button" onClick={() => window.print()}><Printer size={16} /> Print</button>
      </div>
    </header>
    <div className="attendance-sheet-preview-scroll">
      <div className="attendance-sheet-pages">
        {Array.from({ length: pageCount }, (_, pageIndex) => {
          const pageRecords = sortedRecords.slice(pageIndex * rowsPerPage, (pageIndex + 1) * rowsPerPage);
          const pageRows = Array.from({ length: rowsPerPage }, (_, rowIndex) => pageRecords[rowIndex] ?? null);
          return <article className="attendance-sheet-page" key={pageIndex}>
            <header className="attendance-sheet-letterhead">
              <Image src="/da-caraga-logo.jpg" alt="Department of Agriculture Caraga Region" width={90} height={90} priority />
              <div><p>Republic of the Philippines</p><strong>DEPARTMENT OF AGRICULTURE</strong><strong>Caraga Region</strong><p>Capitol Site, Butuan City 8600</p><p>Tel Nos. (085) 817-9581; (085) 818-6366</p></div>
            </header>
            <div className="attendance-sheet-meta">
              <p><strong>Activity Title:</strong><span>{program.title}</span></p>
              <p><strong>Venue:</strong><span>{program.venue}</span></p>
              <p><strong>Date:</strong><span>{sheetDate}</span></p>
            </div>
            <table className="attendance-sheet-table">
              <colgroup>{columnWidths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
              <thead>
                <tr>
                  <th rowSpan={2} scope="col">NO.</th>
                  <th rowSpan={2} scope="col">NAME<small>Surname, Given Name, M.I.</small></th>
                  <th rowSpan={2} scope="col">OFFICE/DIVISION/<br />ADDRESS</th>
                  <th rowSpan={2} scope="col">DESIGNATION</th>
                  <th colSpan={2} scope="colgroup">SEX</th>
                  <th rowSpan={2} scope="col">CONTACT<br />NO.</th>
                  <th rowSpan={2} scope="col">EMAIL<br />ADDRESS</th>
                  <th colSpan={2} scope="colgroup">INDIGENOUS<br />PEOPLE</th>
                  <th rowSpan={2} scope="col">NAME OF<br />TRIBE</th>
                  <th rowSpan={2} scope="col">PWD</th>
                  <th rowSpan={2} scope="col">SOLO<br />PARENT</th>
                  <th rowSpan={2} scope="col" className="attendance-sheet-lgbtqia">L<br />G<br />B<br />T<br />Q</th>
                  <th colSpan={3} scope="colgroup">AGE<small>Please tick if you belong to the group.</small></th>
                  <th colSpan={4} scope="colgroup">SIGNATURE</th>
                </tr>
                <tr>
                  <th scope="col">M</th><th scope="col">F</th>
                  <th scope="col">YES</th><th scope="col">NO</th>
                  <th scope="col">Youth<br />(30yo &amp; below)</th><th scope="col">Middle Age<br />(31–59yo)</th><th scope="col">Senior Citizen<br />(60yo &amp; above)</th>
                  <th scope="col">Breakfast</th><th scope="col">Lunch</th><th scope="col">Dinner</th><th scope="col">Billeting</th>
                </tr>
              </thead>
              <tbody>{pageRows.map((entry, rowIndex) => {
                if (!entry) return <tr className="attendance-sheet-empty-row" key={`empty-${rowIndex}`}>{columnWidths.map((_, columnIndex) => <td key={columnIndex} />)}</tr>;
                const isMale = entry.sexAtBirth === "Male";
                const ageGroup = attendanceAgeGroup(entry.birthdate, referenceDate);
                const designation = entry.designation || ("position" in entry && typeof entry.position === "string" ? entry.position : "");
                return <tr key={entry.id}>
                  <td>{pageIndex * rowsPerPage + rowIndex + 1}</td>
                  <td className="attendance-sheet-name-cell">{entry.sheetName}</td>
                  <td>{entry.office}</td>
                  <td>{designation}</td>
                  <td>{isMale ? "/" : ""}</td><td>{isMale ? "" : "/"}</td>
                  <td>{entry.contactNo}</td><td>{entry.email}</td>
                  <td>{entry.indigenous === "Yes" ? "/" : ""}</td><td>{entry.indigenous === "No" ? "/" : ""}</td>
                  <td>{entry.indigenous === "Yes" ? entry.tribe : ""}</td>
                  <td>{entry.pwd === "Yes" ? "/" : ""}</td><td>{entry.soloParent === "Yes" ? "/" : ""}</td>
                  <td>{entry.lgbtqia === "Yes" ? "/" : ""}</td>
                  <td>{ageGroup === "youth" ? "/" : ""}</td><td>{ageGroup === "middle" ? "/" : ""}</td><td>{ageGroup === "senior" ? "/" : ""}</td>
                  <td /><td /><td /><td />
                </tr>;
              })}</tbody>
            </table>
          </article>;
        })}
      </div>
    </div>
  </section>;
  return portalTarget ? createPortal(view, portalTarget) : view;
}

function ProgramPage({ programs, program, selectedId, onSelect, flow, days, activeDay, onDayChange, onConfirm, onDecline, onViewMap, attendanceAvailable, onAttendanceHere }: { programs: ProgramRecord[]; program: ProgramRecord | null; selectedId: string; onSelect: (id: string) => void; flow: ProgramFlowItem[]; days: string[]; activeDay: string; onDayChange: (day: string) => void; onConfirm: () => void; onDecline: () => void; onViewMap: () => void; attendanceAvailable: boolean; onAttendanceHere: () => void }) {
  return <section className="content-section program-page"><div className="program-toolbar"><ProgramChooser programs={programs} selectedId={selectedId} onChange={onSelect} /><div className="program-attendance-actions"><button type="button" className="button button-primary" disabled={!program} onClick={onConfirm}><CheckCircle2 size={17} /> Attendance Confirmation</button><button type="button" className="button button-outline" disabled={!program} onClick={onDecline}><CircleHelp size={17} /> Can&apos;t Attend</button></div></div>{program ? <><div className="program-hero clay-card"><span className="eyebrow">THE PROGRAM FLOW</span><h2>{program.title}</h2><p>{program.description}</p><div className="daily-attendance-action"><button type="button" className="daily-attendance-cta" disabled={!attendanceAvailable} onClick={onAttendanceHere}><Check size={16} /> Attendance Here</button></div></div>{days.length > 1 && <div className="day-tabs">{days.map((date) => <button key={date} type="button" className={date === activeDay ? "day-tab day-tab-active" : "day-tab"} onClick={() => onDayChange(date)}>{dateLabel(date, { month: "short", day: "numeric" })}</button>)}</div>}<div className="timeline">{flow.map((entry, index) => <article className="timeline-item" key={entry.id}><div className="timeline-rail"><span className="timeline-dot">{index === 0 ? <Flower2 size={13} /> : <span />}</span></div><div className="timeline-card clay-card"><div className="timeline-time">{entry.startTime ? formatTime(entry.startTime) : "Time TBA"}{entry.endTime && <> <span>–</span> {formatTime(entry.endTime)}</>}</div><div className="timeline-copy"><h3>{entry.title}</h3>{entry.description && <p>{entry.description}</p>}{entry.speaker && <span className="timeline-speaker">{entry.speaker}</span>}</div></div></article>)}</div></> : <div className="empty-state clay-card">Choose a program to view its schedule.</div>}</section>;
}

function DailyAttendancePanel({ program, records, onViewAbsentees }: { program: ProgramRecord | null; records: DailyAttendanceRecord[]; onViewAbsentees: () => void }) {
  return <section className="daily-attendance-panel clay-card"><div className="table-heading"><div><span className="eyebrow">DAILY CHECK-INS</span><h2>{program?.title ?? "Choose a program"}</h2></div><button type="button" className="daily-absentees-button" onClick={onViewAbsentees} disabled={!program}>Absentees</button></div><div>{records.length} check-in{records.length === 1 ? "" : "s"}</div></section>;
}

function AbsenteesModal({ program, confirmedAttendees, attendeeDetails, dailyAttendance, onClose }: { program: ProgramRecord; confirmedAttendees: AttendeeSummary[]; attendeeDetails: AttendeeRecord[]; dailyAttendance: DailyAttendanceRecord[]; onClose: () => void }) {
  const days = attendanceDays(program); const [selectedDate, setSelectedDate] = useState(days[0] ?? "");
  const activeDate = days.includes(selectedDate) ? selectedDate : days[0] ?? "";
  const uniqueConfirmedAttendees = uniqueAttendeeSummaries(confirmedAttendees);
  const checked = new Set(dailyAttendance
    .filter((entry) => recordAttendanceDate(entry) === activeDate)
    .map((entry) => attendeeNameKey(entry.firstName, entry.lastName))
    .filter(Boolean));
  const people = uniqueConfirmedAttendees.map((summary) => {
    const identity = summaryNameIdentity(summary);
    const attendee = attendeeDetails.find((entry) => entry.id === summary.id || (identity !== null
      && attendeeNameIdentitiesMatch(identity, { firstName: entry.firstName, lastName: entry.lastName })));
    const nameKey = identity ? attendeeNameKey(identity.firstName, identity.lastName) : "";
    return {
      id: summary.id,
      name: attendee ? displayName(attendee) : summary.name,
      office: attendee?.office.trim() || summary.office?.trim() || "Office not listed",
      checkedIn: Boolean(nameKey && checked.has(nameKey)),
    };
  });
  const checkedInCount = people.filter((person) => person.checkedIn).length;
  const absent = people.filter((person) => activeDate !== "" && !person.checkedIn)
    .sort((a, b) => a.office.localeCompare(b.office, undefined, { sensitivity: "base", numeric: true }) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return <ModalFrame title="Absentees" eyebrow="ATTENDANCE RECONCILIATION" onClose={onClose} className="absentees-modal">
    <div className="absentees-content">
      <div className="absentees-controls">
        <Field label="Attendance date">
          <select value={activeDate} onChange={(event) => setSelectedDate(event.target.value)} disabled={!days.length}>
            {days.map((date) => <option key={date} value={date}>{dateLabel(date)}</option>)}
            {!days.length && <option value="">No event dates available</option>}
          </select>
        </Field>
        <div className="absentees-summary" aria-live="polite"><strong>{absent.length}</strong><span>absent of {people.length} confirmed · {checkedInCount} checked in</span></div>
      </div>
      {!days.length ? <div className="absentees-empty">No program dates are available to reconcile attendance.</div> : absent.length ? <div className="absentees-table-wrap">
        <table className="absentees-table">
          <thead><tr><th scope="col">No.</th><th scope="col">Name</th><th scope="col">Office</th></tr></thead>
          <tbody>{absent.map((entry, index) => <tr key={entry.id}>
            <td>{index + 1}</td><td>{entry.name}</td><td>{entry.office}</td>
          </tr>)}</tbody>
        </table>
      </div> : <div className="absentees-empty">Everyone has checked in for this attendance date.</div>}
    </div>
  </ModalFrame>;
}

function DailyAttendanceModal({ program, busy, onClose, onSubmit }: { program: ProgramRecord; busy: boolean; onClose: () => void; onSubmit: (values: DailyAttendanceValues) => Promise<void> }) {
  const [values, setValues] = useState(emptyDailyAttendance);
  const [customOffice, setCustomOffice] = useState(false);
  const setField = <K extends keyof DailyAttendanceValues>(key: K, value: DailyAttendanceValues[K]) => setValues((previous) => ({ ...previous, [key]: value }));
  return <ModalFrame title="Mark your attendance" eyebrow="ATTENDANCE HERE" onClose={onClose} className="daily-attendance-modal">
    <form className="modal-form" onSubmit={(event) => { event.preventDefault(); void onSubmit(values); }}>
      <div className="form-event-line"><span><CalendarDays size={15} /> {program.title}</span><span>{eventRange(program)}</span></div>
      <div className="form-section-title"><span>01</span><strong>Your name</strong></div>
      <div className="form-grid form-grid-name">
        <Field label="First name"><input autoComplete="given-name" value={values.firstName} onChange={(event) => setField("firstName", event.target.value)} required /></Field>
        <Field label="Middle name" optional><input autoComplete="additional-name" value={values.middleName} onChange={(event) => setField("middleName", event.target.value)} /></Field>
        <Field label="Last name"><input autoComplete="family-name" value={values.lastName} onChange={(event) => setField("lastName", event.target.value)} required /></Field>
          <Field label="Suffix" optional><select value={values.suffix} onChange={(event) => setField("suffix", event.target.value)}><option value="">Select suffix</option>{suffixes.map((suffix) => <option key={suffix}>{suffix}</option>)}</select></Field>
      </div>
      <div className="form-section-title"><span>02</span><strong>Work and personal details</strong></div>
      <div className="form-grid form-grid-four form-grid-personal">
        <Field label="Designation"><input value={values.designation} onChange={(event) => setField("designation", event.target.value)} required /></Field>
        <div className="office-field"><Field label="Office">{customOffice
          ? <input value={values.office} onChange={(event) => setField("office", event.target.value)} placeholder="Enter your office" required />
          : <select value={values.office} onChange={(event) => { if (event.target.value === OTHER_OFFICE_OPTION) { setCustomOffice(true); setField("office", ""); } else setField("office", event.target.value); }} required><option value="">Select office</option>{officeOptions.map((office) => <option key={office} value={office}>{office}</option>)}<option value={OTHER_OFFICE_OPTION}>Others</option></select>}
        </Field>{customOffice && <button type="button" className="office-field-reset" onClick={() => { setCustomOffice(false); setField("office", ""); }}>Choose from the list</button>}</div>
        <Field label="Gender"><select value={values.gender} onChange={(event) => setField("gender", event.target.value as AttendeeFormValues["gender"])} required><option value="">Select gender</option><option>Male</option><option>Female</option></select></Field>
        <Field label="LGBTQIA+"><select value={values.lgbtqia} onChange={(event) => setField("lgbtqia", event.target.value as AttendeeFormValues["lgbtqia"])} required><option value="">Select an option</option><option>No</option><option>Yes</option></select></Field>
      </div>
      <div className="form-grid form-grid-four">
        <Field label="Birthdate"><input type="date" value={values.birthdate} onChange={(event) => setField("birthdate", event.target.value)} required /></Field>
        <Field label="Indigenous People"><select value={values.indigenous} onChange={(event) => { setField("indigenous", event.target.value as AttendeeFormValues["indigenous"]); if (event.target.value !== "Yes") setField("tribe", ""); }} required><option value="">Select an option</option><option>No</option><option>Yes</option></select></Field>
        {values.indigenous === "Yes" && <Field label="Name of Tribe"><input value={values.tribe} onChange={(event) => setField("tribe", event.target.value)} required /></Field>}
        <Field label="PWD"><select value={values.pwd} onChange={(event) => setField("pwd", event.target.value as AttendeeFormValues["pwd"])} required><option value="">Select an option</option><option>No</option><option>Yes</option></select></Field>
        <Field label="Solo Parent"><select value={values.soloParent} onChange={(event) => setField("soloParent", event.target.value as AttendeeFormValues["soloParent"])} required><option value="">Select an option</option><option>No</option><option>Yes</option></select></Field>
      </div>
      <div className="form-grid form-grid-two">
        <Field label="Email"><input type="email" autoComplete="email" value={values.email} onChange={(event) => setField("email", event.target.value)} required /></Field>
        <Field label="Contact No."><input type="tel" autoComplete="tel" value={values.contactNo} onChange={(event) => setField("contactNo", event.target.value)} required /></Field>
      </div>
      <p className="form-privacy"><CheckCircle2 size={15} /> Your details are visible to Secretariat administrators.</p>
      <div className="modal-actions"><button type="button" className="button button-quiet" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? "Submitting…" : "Submit attendance"}</button></div>
    </form>
  </ModalFrame>;
}

function DailyAttendanceConfirmationModal({ record, onClose }: { record: DailyAttendanceConfirmation; onClose: () => void }) {
  return <ModalFrame title="Attendance confirmed" eyebrow="CHECK-IN COMPLETE" onClose={onClose} className="daily-attendance-confirmation"><div className="daily-attendance-confirmation-body"><CheckCircle2 size={30} /><p>{displayName(record)} — {record.programTitle}</p><button type="button" className="button button-primary" onClick={onClose}>Done</button></div></ModalFrame>;
}

function RoomAssignmentPage({ assignments, programs, selectedId, onSelect }: { assignments: RoomAssignment[]; programs: ProgramRecord[]; selectedId: string; onSelect: (id: string) => void }) {
  const [expandedRooms, setExpandedRooms] = useState<Record<string, boolean>>({});
  const roomGroups = Object.values(assignments.reduce<Record<string, { key: string; building: string; roomNo: string; people: RoomAssignment[] }>>((result, assignment) => {
    const key = JSON.stringify([assignment.building, assignment.roomNo]);
    (result[key] ??= { key, building: assignment.building, roomNo: assignment.roomNo, people: [] }).people.push(assignment);
    return result;
  }, {})).sort((a, b) => `${a.building}-${a.roomNo}`.localeCompare(`${b.building}-${b.roomNo}`));

  return <section className="content-section room-page">
    <div className="room-toolbar"><ProgramChooser programs={programs} selectedId={selectedId} onChange={onSelect} /></div>
    <div className="table-card clay-card">
      <div className="table-heading"><div><span className="eyebrow"><span className="eyebrow-line" /> YOUR BILLETING</span><h2>Room assignments</h2><p>Find your name and settle in.</p></div><span className="table-total"><strong>{assignments.length}</strong> {assignments.length === 1 ? "PERSON" : "PEOPLE"}</span></div>
      <div className="assignment-room-list">{roomGroups.length ? roomGroups.map((room, index) => {
        const expanded = Boolean(expandedRooms[room.key]);
        const roomLabel = `${room.building} - ${room.roomNo}`;
        const peopleId = `assignment-room-${index}`;
        return <section className="assignment-room-group" key={room.key}>
          <button type="button" className="assignment-room-toggle" aria-expanded={expanded} aria-controls={peopleId} onClick={() => setExpandedRooms((current) => ({ ...current, [room.key]: !current[room.key] }))}>
            <span className="assignment-room-icon"><DoorOpen size={17} /></span><span className="assignment-room-label">{roomLabel}</span><span className="assignment-room-count">{room.people.length} {room.people.length === 1 ? "person" : "people"}</span><ChevronDown className={expanded ? "assignment-room-chevron is-expanded" : "assignment-room-chevron"} size={18} />
          </button>
          {expanded && <ul className="assignment-room-people" id={peopleId} aria-label={`Attendees assigned to ${roomLabel}`}>{[...room.people].sort((a, b) => a.attendeeName.localeCompare(b.attendeeName)).map((person) => <li key={person.id}><span className="attendee-name-cell">{person.attendeeName}</span></li>)}</ul>}
        </section>;
      }) : <div className="table-empty"><span className="table-empty-icon"><DoorOpen size={22} /></span><strong>Room assignments are being prepared.</strong><span>Once rooms are assigned, you’ll find your details here.</span></div>}</div>
      <div className="privacy-note"><CheckCircle2 size={15} /> Select a building and room to view its assigned attendees.</div>
    </div>
  </section>;
}
function ContestPage({ contests, programs, selectedId, onSelect }: { contests: ContestEntry[]; programs: ProgramRecord[]; selectedId: string; onSelect: (id: string) => void }) {
  const [expandedContests, setExpandedContests] = useState<Record<string, boolean>>({});
  const sorted = [...contests].sort((a, b) => `${a.date}-${a.time}-${a.name}`.localeCompare(`${b.date}-${b.time}-${b.name}`));

  return <section className="content-section contest-page">
    <div className="contest-toolbar"><ProgramChooser programs={programs} selectedId={selectedId} onChange={onSelect} /></div>
    {sorted.length ? <div className="contest-list">{sorted.map((contest, index) => {
      const expanded = Boolean(expandedContests[contest.id]);
      const detailsId = `contest-details-${index}`;
      const criteria = contest.criteria ?? [];
      return <article className="contest-card clay-card" key={contest.id}>
        <button type="button" className="contest-accordion-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpandedContests((current) => ({ ...current, [contest.id]: !current[contest.id] }))}>
          <span className="contest-accordion-icon"><Trophy size={18} /></span>
          <span className="contest-accordion-copy"><strong>{contest.name}</strong><small>{dateLabel(contest.date)} · {contest.time ? formatTime(contest.time) : "Time to be announced"}</small></span>
          <ChevronDown className={expanded ? "contest-accordion-chevron is-expanded" : "contest-accordion-chevron"} size={19} />
        </button>
        <div className="contest-details" id={detailsId} hidden={!expanded}>
          <section className="contest-detail-panel"><span className="eyebrow">MECHANICS</span><p>{contest.mechanics || "Contest mechanics will be shared soon."}</p></section>
          <section className="contest-detail-panel"><span className="eyebrow">CRITERIA</span>{criteria.length ? <ul className="contest-criteria-list">{criteria.map((criterion) => <li key={criterion.id}><span>{criterion.item}</span><strong>{Number(criterion.percentage) || 0}%</strong></li>)}</ul> : <p>Contest criteria will be shared soon.</p>}</section>
        </div>
      </article>;
    })}</div> : <div className="empty-state clay-card"><span className="empty-icon"><Trophy size={22} /></span><h3>Contest details are being prepared.</h3><p>Published contests for the selected program will appear here.</p></div>}
  </section>;
}
function ContestManagement({ contests, programs, selectedId, onSelect, onCreate, onEdit, onDelete }: { contests: ContestEntry[]; programs: ProgramRecord[]; selectedId: string; onSelect: (id: string) => void; onCreate: () => void; onEdit: (entry: ContestEntry) => void; onDelete: (entry: ContestEntry) => void }) {
  return <section className="content-section manage-section">
    <div className="contest-management-toolbar"><ProgramChooser programs={programs} selectedId={selectedId} onChange={onSelect} /><button type="button" className="button button-primary" onClick={onCreate} disabled={!programs.length}><Plus size={16} /> New contest entry</button></div>
    <header className="manage-heading contest-manage-heading"><div><span className="eyebrow"><span className="eyebrow-line" /> CONTEST MANAGEMENT</span><h2>Contest entries.</h2><p>{programs.find((program) => program.id === selectedId)?.title ?? "Select a program to manage its contests."}</p></div><span className="contest-entry-count">{contests.length} {contests.length === 1 ? "ENTRY" : "ENTRIES"}</span></header>
    {contests.length ? <div className="contest-admin-list">{contests.map((entry) => <article className="clay-card contest-admin-card" key={entry.id}>
      <span className="program-list-icon contest-admin-icon"><Trophy size={18} /></span>
      <div className="contest-admin-copy"><span className="list-date">{dateLabel(entry.date)}{entry.time ? ` · ${formatTime(entry.time)}` : ""}</span><h3>{entry.name}</h3><p>{(entry.criteria ?? []).length} {(entry.criteria ?? []).length === 1 ? "criterion" : "criteria"}</p></div>
      <div className="contest-admin-actions"><button type="button" className="soft-icon-button" onClick={() => onEdit(entry)} aria-label={`Edit ${entry.name}`} title="Edit contest"><Edit3 size={15} /></button><button type="button" className="soft-icon-button soft-icon-danger" onClick={() => onDelete(entry)} aria-label={`Delete ${entry.name}`} title="Delete contest"><Trash2 size={15} /></button></div>
    </article>)}</div> : <div className="empty-state clay-card"><span className="empty-icon"><Trophy size={22} /></span><h3>No contest entries yet.</h3><p>Add contests and criteria for the selected program.</p><button type="button" className="button button-primary" onClick={onCreate} disabled={!programs.length}><Plus size={16} /> Add contest entry</button></div>}
  </section>;
}
function ProgramManagement({ programs, onCreate, onEdit, onDelete }: { programs: ProgramRecord[]; onCreate: () => void; onEdit: (entry: ProgramRecord) => void; onDelete: (entry: ProgramRecord) => void }) {
  return <section className="content-section manage-section">
    <header className="manage-heading">
      <div><span className="eyebrow"><span className="eyebrow-line" /> PROGRAM MANAGEMENT</span><h2>Manage programs.</h2><p>Create events and keep their schedules up to date.</p></div>
      <button type="button" className="button button-primary" onClick={onCreate}><Plus size={16} /> New program</button>
    </header>
    {programs.length ? <div className="program-list">{programs.map((entry) => <article className="clay-card program-list-card" key={entry.id}>
      <span className="program-list-icon"><CalendarDays size={19} /></span>
      <div className="program-list-copy"><span className="list-date">{eventRange(entry)}</span><h3>{entry.title}</h3><p>{entry.description || "No program description has been added."}</p><span className="list-flow-count"><ClipboardList size={13} /> {(entry.flow ?? []).length} scheduled {(entry.flow ?? []).length === 1 ? "session" : "sessions"}{entry.venue ? <> <span aria-hidden="true">·</span> <MapPin size={12} /> {entry.venue}</> : null}</span></div>
      <div className="program-list-actions"><button type="button" className="soft-icon-button" onClick={() => onEdit(entry)} aria-label={`Edit ${entry.title}`} title="Edit program"><Edit3 size={15} /></button><button type="button" className="soft-icon-button soft-icon-danger" onClick={() => onDelete(entry)} aria-label={`Delete ${entry.title}`} title="Delete program"><Trash2 size={15} /></button></div>
    </article>)}</div> : <div className="empty-state clay-card"><span className="empty-icon"><CalendarDays size={22} /></span><h3>No programs yet.</h3><p>Create the first program to add its schedule and event details.</p><button type="button" className="button button-primary" onClick={onCreate}><Plus size={16} /> Create a program</button></div>}
  </section>;
}
function RoomManagement({ programs, program, rooms, assignments, attendees, unassignedCount, onSelect, onCreate, onEdit, onDelete, onFinalize }: { programs: ProgramRecord[]; program: ProgramRecord | null; rooms: RoomRecord[]; assignments: RoomAssignment[]; attendees: AttendeeRecord[]; unassignedCount: number; onSelect: (id: string) => void; onCreate: () => void; onEdit: (entry: RoomRecord) => void; onDelete: (entry: RoomRecord) => void; onFinalize: () => void }) {
  const totalCapacity = rooms.reduce((total, room) => total + Math.max(0, Number(room.capacity) || 0), 0);
  const eligibleAttendees = attendees.filter((attendee) => attendee.billeting === "Yes" && attendee.includeInRoomAssignment === true && attendee.roomAssignmentApproval === "Approved").length;
  const availableCapacity = Math.max(0, totalCapacity - assignments.length);

  return <section className="content-section manage-section">
    <div className="room-manage-top"><ProgramChooser programs={programs} selectedId={program?.id ?? ""} onChange={onSelect} /><button type="button" className="button button-outline" onClick={onFinalize} disabled={!rooms.length}><CheckCircle2 size={16} /> Finalize room assignment</button></div>
    <div className="room-summary-strip"><div><span>ROOMS</span><strong>{rooms.length}</strong></div><div><span>TOTAL CAPACITY</span><strong>{totalCapacity}</strong></div><div><span>ASSIGNED</span><strong>{assignments.length}</strong></div><div className={unassignedCount ? "summary-alert" : ""}><span>AWAITING ROOM</span><strong>{unassignedCount}</strong></div></div>
    <header className="manage-heading room-manage-heading"><div><span className="eyebrow"><span className="eyebrow-line" /> ROOM MANAGEMENT</span><h2>{program ? `${program.title} rooms.` : "Room assignments."}</h2><p>Manage room capacity and assignment readiness.</p></div><button type="button" className="button button-primary" onClick={onCreate} disabled={!program}><Plus size={16} /> Add room</button></header>
    {rooms.length ? <div className="room-card-grid">{rooms.map((room) => {
      const occupants = assignments.filter((assignment) => assignment.building === room.building && assignment.roomNo === room.roomNo && assignment.sexScope === room.sexScope).length;
      const capacity = Math.max(0, Number(room.capacity) || 0);
      const occupancy = capacity ? Math.min(100, Math.round((occupants / capacity) * 100)) : 0;
      return <article className="clay-card room-manage-card" key={room.id}>
        <div className="room-card-top"><span className={`room-type-icon ${room.sexScope.toLowerCase()}`}><DoorOpen size={17} /></span><span className={room.finalized ? "finalized-tag" : "draft-tag"}><span />{room.finalized ? "FINALIZED" : "DRAFT"}</span></div>
        <span className="room-building-label">{room.building}</span><h3 className="room-number-heading">Room {room.roomNo}</h3>
        <div className="room-card-meta"><span>{room.sexScope} room</span><span>{occupants} / {capacity} assigned</span></div><div className="room-capacity-track" role="progressbar" aria-label={`Room ${room.roomNo} occupancy`} aria-valuenow={occupants} aria-valuemin={0} aria-valuemax={capacity}><span style={{ width: `${occupancy}%` }} /></div>
        <div className="room-card-actions"><button type="button" onClick={() => onEdit(room)}><Edit3 size={13} /> Edit room</button><button type="button" onClick={() => onDelete(room)}><Trash2 size={13} /> Remove</button></div>
      </article>;
    })}</div> : <div className="empty-state clay-card room-empty-card"><span className="empty-icon"><DoorOpen size={22} /></span><h3>{program ? "No rooms configured yet." : "Choose a program first."}</h3><p>{program ? "Add rooms to prepare for automatic billeting assignments." : "Select a program to manage its room assignments."}</p>{program && <button type="button" className="button button-primary" onClick={onCreate}><Plus size={16} /> Add the first room</button>}</div>}
    <aside className="assignment-footnote"><Flower2 size={18} className="footnote-flower" /><span><strong>Assignment readiness</strong><span>{eligibleAttendees} approved attendee{eligibleAttendees === 1 ? " is" : "s are"} eligible for room assignment. {availableCapacity} seat{availableCapacity === 1 ? "" : "s"} remain available.</span></span><span className="assigned-badge"><CheckCircle2 size={14} /> {unassignedCount ? `${unassignedCount} awaiting` : "Ready"}</span></aside>
  </section>;
}

function ModalFrame({ title, eyebrow, children, onClose, className = "", closeOnEscape = true }: { title: string; eyebrow?: string; children: React.ReactNode; onClose: () => void; className?: string; closeOnEscape?: boolean }) {
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  useEffect(() => { if (!closeOnEscape) return; const handleKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); }; window.addEventListener("keydown", handleKey); return () => window.removeEventListener("keydown", handleKey); }, [closeOnEscape, onClose]);
  useEffect(() => { setPortalTarget(document.body); }, []);
  const modal = <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section className={`modal-card clay-card ${className}`} role="dialog" aria-modal="true" aria-label={title}><header className="modal-header"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2></div><button className="modal-close" type="button" onClick={onClose} aria-label="Close"><X size={19} /></button></header>{children}</section></div>;
  return portalTarget ? createPortal(modal, portalTarget) : modal;
}

function ConfirmDialog({ title, copy, confirmLabel, busy, className = "", onCancel, onConfirm }: { title: string; copy: string; confirmLabel: string; busy?: boolean; className?: string; onCancel: () => void; onConfirm: () => void }) {
  return <ModalFrame title={title} eyebrow="PLEASE CONFIRM" onClose={onCancel} className={`confirm-dialog ${className}`}><div className="confirm-dialog-copy"><p>{copy}</p></div><div className="modal-actions"><button type="button" className="button button-quiet" onClick={onCancel}>Go back</button><button type="button" className="button button-primary" disabled={busy} onClick={onConfirm}>{confirmLabel}<ArrowRight size={16} /></button></div></ModalFrame>;
}

function ProgramModal({ program, busy, onClose, onSave }: { program: ProgramRecord | null; busy: boolean; onClose: () => void; onSave: (values: Omit<ProgramRecord, "id">, id?: string) => Promise<void> }) {
  const [title, setTitle] = useState(program?.title ?? ""); const [description, setDescription] = useState(program?.description ?? ""); const [theme, setTheme] = useState(program?.theme ?? ""); const [dateFrom, setDateFrom] = useState(program?.dateFrom ?? ""); const [dateTo, setDateTo] = useState(program?.dateTo ?? ""); const [venue, setVenue] = useState(program?.venue ?? ""); const [flow, setFlow] = useState<ProgramFlowItem[]>(program?.flow ?? []);
  function addFlow() { setFlow((current) => [...current, { id: crypto.randomUUID(), date: dateFrom, startTime: "", endTime: "", title: "", description: "", speaker: "" }]); }
  function patchFlow(index: number, key: keyof ProgramFlowItem, value: string) { setFlow((current) => current.map((entry, i) => i === index ? { ...entry, [key]: value } : entry)); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await onSave({
      title: title.trim(),
      description: description.trim(),
      theme: theme.trim(),
      dateFrom,
      dateTo,
      venue: venue.trim(),
      flow: flow.filter((entry) => entry.title.trim()).map((entry) => ({
        ...entry,
        title: entry.title.trim(),
        description: entry.description?.trim() ?? "",
        speaker: entry.speaker?.trim() ?? "",
      })),
    }, program?.id);
  }

  return <ModalFrame title={program ? "Edit program" : "Create a program"} eyebrow="PROGRAM DETAILS" onClose={onClose} className="program-modal">
    <form className="modal-form" onSubmit={submit}>
      <div className="form-grid form-grid-two">
        <Field label="Program name"><input value={title} onChange={(event) => setTitle(event.target.value)} required /></Field>
        <Field label="Theme" optional><input value={theme} onChange={(event) => setTheme(event.target.value)} /></Field>
      </div>
      <Field label="Description"><textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
      <div className="form-grid form-grid-three">
        <Field label="Date from"><input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} required /></Field>
        <Field label="Date to"><input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} required /></Field>
        <Field label="Venue"><input value={venue} onChange={(event) => setVenue(event.target.value)} required /></Field>
      </div>
      <div className="flow-editor-list">
        {flow.map((entry, index) => <div className="flow-editor-card" key={entry.id}>
          <Field label="Session title"><input value={entry.title} onChange={(event) => patchFlow(index, "title", event.target.value)} required /></Field>
          <div className="form-grid form-grid-two">
            <Field label="Session description" optional><textarea rows={2} value={entry.description ?? ""} onChange={(event) => patchFlow(index, "description", event.target.value)} /></Field>
            <Field label="Speaker" optional><input value={entry.speaker ?? ""} onChange={(event) => patchFlow(index, "speaker", event.target.value)} /></Field>
          </div>
          <div className="form-grid form-grid-three">
            <Field label="Date"><input type="date" value={entry.date} onChange={(event) => patchFlow(index, "date", event.target.value)} /></Field>
            <Field label="Start"><input type="time" value={entry.startTime} onChange={(event) => patchFlow(index, "startTime", event.target.value)} /></Field>
            <Field label="End"><input type="time" value={entry.endTime} onChange={(event) => patchFlow(index, "endTime", event.target.value)} /></Field>
          </div>
        </div>)}
      </div>
      <button type="button" className="small-add-button" onClick={addFlow}><Plus size={14} /> Add session</button>
      <div className="modal-actions">
        <button type="button" className="button button-quiet" onClick={onClose}>Cancel</button>
        <button className="button button-primary" disabled={busy}>Save program</button>
      </div>
    </form>
  </ModalFrame>;
}

function ContestModal({ programs, defaultProgramId, contest, busy, onClose, onSave }: { programs: ProgramRecord[]; defaultProgramId: string; contest: ContestEntry | null; busy: boolean; onClose: () => void; onSave: (values: Omit<ContestEntry, "id" | "createdAt" | "updatedAt">, id?: string) => Promise<void> }) {
  const [programId, setProgramId] = useState(contest?.programId ?? defaultProgramId); const [name, setName] = useState(contest?.name ?? ""); const [date, setDate] = useState(contest?.date ?? ""); const [time, setTime] = useState(contest?.time ?? ""); const [mechanics, setMechanics] = useState(contest?.mechanics ?? ""); const [criteria, setCriteria] = useState<ContestCriterion[]>(contest?.criteria ?? []);
  function addCriterion() {
    setCriteria((current) => [...current, { id: crypto.randomUUID(), item: "", percentage: 0 }]);
  }
  function updateCriterionItem(id: string, item: string) {
    setCriteria((current) => current.map((criterion) => criterion.id === id ? { ...criterion, item } : criterion));
  }
  function updateCriterionPercentage(id: string, percentage: number) {
    setCriteria((current) => current.map((criterion) => criterion.id === id ? { ...criterion, percentage } : criterion));
  }
  function removeCriterion(id: string) {
    setCriteria((current) => current.filter((criterion) => criterion.id !== id));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await onSave({
      programId,
      name: name.trim(),
      date,
      time,
      mechanics: mechanics.trim(),
      criteria: criteria.filter((criterion) => criterion.item.trim()).map((criterion) => ({
        ...criterion,
        item: criterion.item.trim(),
        percentage: Number(criterion.percentage) || 0,
      })),
    }, contest?.id);
  }

  return <ModalFrame title={contest ? "Edit contest entry" : "Add contest entry"} eyebrow="CONTEST DETAILS" onClose={onClose} className="contest-modal">
    <form className="modal-form" onSubmit={submit}>
      <Field label="Program">
        <select value={programId} onChange={(event) => setProgramId(event.target.value)} required>
          <option value="">Select a program</option>
          {programs.map((program) => <option key={program.id} value={program.id}>{program.title}</option>)}
        </select>
      </Field>
      <Field label="Contest name"><input value={name} onChange={(event) => setName(event.target.value)} required /></Field>
      <div className="form-grid form-grid-two">
        <Field label="Date"><input type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></Field>
        <Field label="Time"><input type="time" value={time} onChange={(event) => setTime(event.target.value)} required /></Field>
      </div>
      <Field label="Mechanics"><textarea rows={4} value={mechanics} onChange={(event) => setMechanics(event.target.value)} required /></Field>
      <section className="contest-criteria-editor" aria-labelledby="contest-criteria-heading">
        <div className="contest-criteria-editor-heading">
          <div>
            <strong id="contest-criteria-heading">Judging criteria</strong>
            <span>Add each scoring item and its percentage weight.</span>
          </div>
          <button type="button" className="small-add-button" onClick={addCriterion}><Plus size={14} /> Add criterion</button>
        </div>
        {criteria.length ? criteria.map((criterion) => <div className="contest-criterion-editor-row" key={criterion.id}>
          <Field label="Criterion">
            <input value={criterion.item} onChange={(event) => updateCriterionItem(criterion.id, event.target.value)} />
          </Field>
          <Field label="Weight (%)">
            <input type="number" min="0" max="100" step="any" value={criterion.percentage} onChange={(event) => updateCriterionPercentage(criterion.id, event.currentTarget.valueAsNumber || 0)} />
          </Field>
          <button type="button" className="soft-icon-button soft-icon-danger contest-criterion-remove" aria-label={`Remove ${criterion.item || "criterion"}`} title="Remove criterion" onClick={() => removeCriterion(criterion.id)}><Trash2 size={15} /></button>
        </div>) : <p className="flow-empty">No criteria added yet. Use “Add criterion” to set up judging weights.</p>}
      </section>
      <div className="modal-actions">
        <button type="button" className="button button-quiet" onClick={onClose}>Cancel</button>
        <button className="button button-primary" disabled={busy}>Save contest</button>
      </div>
    </form>
  </ModalFrame>;
}

function RoomModal({ programId, room, busy, onClose, onSave }: { programId: string; room: RoomRecord | null; busy: boolean; onClose: () => void; onSave: (values: Omit<RoomRecord, "id" | "finalized">, id?: string) => Promise<void> }) {
  const [building, setBuilding] = useState(room?.building ?? ""); const [roomNo, setRoomNo] = useState(room?.roomNo ?? ""); const [sexScope, setSexScope] = useState<"Male" | "Female">(room?.sexScope ?? "Male"); const [capacity, setCapacity] = useState(room?.capacity ?? 1);
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void onSave({ programId, building: building.trim(), roomNo: roomNo.trim(), sexScope, capacity: Number(capacity) }, room?.id); }
  return <ModalFrame title={room ? "Update room" : "Add room"} eyebrow="ROOM DETAILS" onClose={onClose} className="room-modal"><form className="modal-form" onSubmit={submit}><div className="form-grid form-grid-two"><Field label="Building"><input value={building} onChange={(event) => setBuilding(event.target.value)} required /></Field><Field label="Room number"><input value={roomNo} onChange={(event) => setRoomNo(event.target.value)} required /></Field></div><div className="form-grid form-grid-two"><Field label="Sex scope"><select value={sexScope} onChange={(event) => setSexScope(event.target.value as "Male" | "Female")}><option>Male</option><option>Female</option></select></Field><Field label="Capacity"><input type="number" min="1" value={capacity} onChange={(event) => setCapacity(Number(event.target.value))} required /></Field></div><div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={busy}>Save room</button></div></form></ModalFrame>;
}
