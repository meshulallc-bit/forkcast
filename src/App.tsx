import { useEffect, useState } from 'react'
import * as XLSX from 'xlsx'
import './App.css'
import { meals as baseMeals, type Meal, type MealCategory } from './mealData'
import { importedWeeklySelections } from './selectionHistory'

type MealStatus = Meal['status']
type Quantities = Record<string, { david: number; lynn: number }>
type ChefNotes = Record<string, string>
type MealOverrides = Record<string, Partial<Meal>>
type Screen = 'home' | 'pick' | 'review' | 'history'
type MenuView = 'block' | 'table'
type HistoryView = 'card' | 'list'
type MealCategoryFilter = MealCategory | 'main' | 'all'
type TableSortKey = 'description' | 'status' | 'category' | 'expiresAt' | 'lastOrderedDate' | 'timesOrdered' | 'feedback' | 'chefNotes' | 'lynnRating' | 'davidRating'
type NewMealDraft = { category: MealCategory; description: string }
type ImportMealDraft = { text: string }
type ImportMealEntry = { description: string; category: MealCategory }
type RatingDrafts = Record<string, number | null>
type SelectionDraft = {
  selectedMealIds: string[]
  quantities: Quantities
  chefNotes: ChefNotes
  extraSmall: number
  extraLarge: number
}

type CommentEntry = {
  id: string
  author: string
  date: string
  text: string
}

type RatingEntry = {
  id: string
  mealId: string
  author: 'David' | 'Lynn'
  weekOf: string
  rating: number
}

type WeeklySelection = {
  weekOf: string
  submittedAt: string
  extraSmall?: number
  extraLarge?: number
  selections: {
    mealId?: string
    description: string
    davidQuantity: number
    lynnQuantity: number
    notesForChef: string
    comments: string
  }[]
}

type StoredAppData = {
  submittedWeeks: WeeklySelection[]
  selectionDrafts: Record<string, SelectionDraft>
  mealOverrides: MealOverrides
  customMeals: Meal[]
  deletedMealIds: string[]
  mealComments: Record<string, CommentEntry[]>
  editedComments: Record<string, Partial<CommentEntry>>
  deletedCommentIds: string[]
  mealRatings: Record<string, RatingEntry[]>
  unmatchedEdits: Record<string, string>
  completedRatingWeeks: string[]
  sentFeedbackWeeks: string[]
  feedbackSubmittedAt: Record<string, string>
  resumeReviewWeekOf?: string
}

const storageKey = 'forkcast-v2'
const rollbackMigrationKey = 'forkcast-rollback-dec-6-restore-nov-29-v1'
const januaryDraftMigrationKey = 'forkcast-move-jan-3-draft-to-jan-10-v1'
const rollbackWeekOf = '2026-12-06'
const resumeWeekOf = '2026-11-29'
const mistakenDraftWeekOf = '2027-01-03'
const correctedDraftWeekOf = '2027-01-10'

const categoryLabels: Record<MealCategory, string> = {
  breakfast: 'Breakfast',
  lunchDinner: 'Lunch / Dinner',
  lowCalorie: 'Low Calorie',
}

const categoryTargets: Record<MealCategory, number> = {
  breakfast: 1,
  lunchDinner: 2,
  lowCalorie: 2,
}

const statusLabels: Record<MealStatus, string> = {
  notOrdered: 'Not Ordered',
  ordered: 'Ordered',
  favorite: 'Favorite',
  doNotOrderAgain: 'Do Not Order Again',
}

function loadStoredData(): StoredAppData {
  const fallback = { submittedWeeks: [], selectionDrafts: {}, mealOverrides: {}, customMeals: [], deletedMealIds: [], mealComments: {}, editedComments: {}, deletedCommentIds: [], mealRatings: {}, unmatchedEdits: {}, completedRatingWeeks: [], sentFeedbackWeeks: [], feedbackSubmittedAt: {}, resumeReviewWeekOf: undefined }

  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) {
      localStorage.setItem(rollbackMigrationKey, 'applied')
      return fallback
    }
    const parsed = JSON.parse(raw) as Partial<StoredAppData>
    const data: StoredAppData = {
      submittedWeeks: parsed.submittedWeeks ?? [],
      selectionDrafts: parsed.selectionDrafts ?? {},
      mealOverrides: parsed.mealOverrides ?? {},
      customMeals: parsed.customMeals ?? [],
      deletedMealIds: parsed.deletedMealIds ?? [],
      mealComments: parsed.mealComments ?? {},
      editedComments: parsed.editedComments ?? {},
      deletedCommentIds: parsed.deletedCommentIds ?? [],
      mealRatings: parsed.mealRatings ?? {},
      unmatchedEdits: parsed.unmatchedEdits ?? {},
      completedRatingWeeks: parsed.completedRatingWeeks ?? [],
      sentFeedbackWeeks: parsed.sentFeedbackWeeks ?? [],
      feedbackSubmittedAt: parsed.feedbackSubmittedAt ?? {},
      resumeReviewWeekOf: parsed.resumeReviewWeekOf,
    }
    let migrated = data
    if (!localStorage.getItem(rollbackMigrationKey)) {
      migrated = rollbackDecemberAndRestoreNovember(migrated)
      localStorage.setItem(rollbackMigrationKey, 'applied')
    }
    if (!localStorage.getItem(januaryDraftMigrationKey)) {
      migrated = moveJanuaryDraftToFollowingWeek(migrated)
      localStorage.setItem(januaryDraftMigrationKey, 'applied')
    }
    localStorage.setItem(storageKey, JSON.stringify(migrated))
    return migrated
  } catch {
    return fallback
  }
}

function selectionMealId(selection: WeeklySelection['selections'][number], data: StoredAppData) {
  if (selection.mealId) return selection.mealId
  const meal = [...baseMeals, ...data.customMeals].find((item) => normalizeDescription(item.description) === normalizeDescription(selection.description))
  return meal?.id ?? historyMealId(selection.description)
}

function draftFromSubmittedWeek(week: WeeklySelection, data: StoredAppData): SelectionDraft {
  const selectedMealIds: string[] = []
  const quantities: Quantities = {}
  const chefNotes: ChefNotes = {}

  for (const selection of week.selections) {
    const mealId = selectionMealId(selection, data)
    if (!selectedMealIds.includes(mealId)) selectedMealIds.push(mealId)
    quantities[mealId] = { david: selection.davidQuantity, lynn: selection.lynnQuantity }
    chefNotes[mealId] = selection.notesForChef
  }

  return {
    selectedMealIds,
    quantities,
    chefNotes,
    extraSmall: week.extraSmall ?? 2,
    extraLarge: week.extraLarge ?? 2,
  }
}

function rollbackDecemberAndRestoreNovember(data: StoredAppData): StoredAppData {
  const novemberSubmission = data.submittedWeeks.find((week) => week.weekOf === resumeWeekOf)
  const existingNovemberDraft = data.selectionDrafts[resumeWeekOf]
  const submittedNovemberDraft = novemberSubmission ? draftFromSubmittedWeek(novemberSubmission, data) : undefined
  const novemberDraft = existingNovemberDraft && submittedNovemberDraft ? {
    ...submittedNovemberDraft,
    ...existingNovemberDraft,
    selectedMealIds: existingNovemberDraft.selectedMealIds.length > 0 ? existingNovemberDraft.selectedMealIds : submittedNovemberDraft.selectedMealIds,
    quantities: { ...submittedNovemberDraft.quantities, ...existingNovemberDraft.quantities },
    chefNotes: { ...submittedNovemberDraft.chefNotes, ...existingNovemberDraft.chefNotes },
  } : existingNovemberDraft ?? submittedNovemberDraft
  const removedSubmissions = data.submittedWeeks.filter((week) => week.weekOf === rollbackWeekOf || week.weekOf === resumeWeekOf)
  const remainingSubmittedWeeks = data.submittedWeeks.filter((week) => week.weekOf !== rollbackWeekOf && week.weekOf !== resumeWeekOf)
  const removalCounts = new Map<string, { count: number; description: string }>()

  for (const week of removedSubmissions) {
    for (const selection of week.selections) {
      const mealId = selectionMealId(selection, data)
      const existing = removalCounts.get(mealId)
      removalCounts.set(mealId, { count: (existing?.count ?? 0) + 1, description: selection.description })
    }
  }

  const mealOverrides = { ...data.mealOverrides }
  const catalogMeals = [...baseMeals, ...data.customMeals]

  for (const [mealId, removal] of removalCounts) {
    const existingOverride = mealOverrides[mealId]
    if (!existingOverride) continue
    const baseMeal = catalogMeals.find((meal) => meal.id === mealId || normalizeDescription(meal.description) === normalizeDescription(removal.description))
    const baseTimesOrdered = baseMeal?.timesOrdered ?? 0
    const currentTimesOrdered = existingOverride.timesOrdered ?? baseTimesOrdered
    const timesOrdered = Math.max(baseTimesOrdered, currentTimesOrdered - removal.count)
    const remainingDates = [
      ...(baseMeal?.lastOrderedDate.match(/^\d{4}-\d{2}-\d{2}$/) ? [baseMeal.lastOrderedDate] : []),
      ...importedWeeklySelections
        .filter((week) => week.selections.some((selection) => {
          const importedDescription = data.unmatchedEdits[`${selection.description}-`] ?? selection.description
          return selectionMealId(selection, data) === mealId || normalizeDescription(importedDescription) === normalizeDescription(removal.description)
        }))
        .map((week) => week.weekOf),
      ...remainingSubmittedWeeks
        .filter((week) => week.selections.some((selection) => selectionMealId(selection, data) === mealId || normalizeDescription(selection.description) === normalizeDescription(removal.description)))
        .map((week) => week.weekOf),
    ].sort((a, b) => b.localeCompare(a))
    const status = existingOverride.status && existingOverride.status !== 'ordered'
      ? existingOverride.status
      : timesOrdered > baseTimesOrdered ? 'ordered' : baseMeal?.status ?? (timesOrdered > 0 ? 'ordered' : 'notOrdered')

    mealOverrides[mealId] = {
      ...existingOverride,
      status,
      timesOrdered,
      lastOrderedDate: remainingDates[0] ?? 'Never',
    }
  }

  const selectionDrafts = { ...data.selectionDrafts }
  delete selectionDrafts[rollbackWeekOf]
  if (novemberDraft) selectionDrafts[resumeWeekOf] = novemberDraft

  return {
    ...data,
    submittedWeeks: remainingSubmittedWeeks,
    selectionDrafts,
    mealOverrides,
    resumeReviewWeekOf: novemberDraft ? resumeWeekOf : undefined,
  }
}

function moveJanuaryDraftToFollowingWeek(data: StoredAppData): StoredAppData {
  const draft = data.selectionDrafts[mistakenDraftWeekOf]
  if (!draft) return data

  const selectionDrafts: Record<string, SelectionDraft> = {
    ...data.selectionDrafts,
    [correctedDraftWeekOf]: draft,
  }
  delete selectionDrafts[mistakenDraftWeekOf]

  return { ...data, selectionDrafts }
}

function saveStoredData(data: StoredAppData) {
  localStorage.setItem(storageKey, JSON.stringify(data))
}

function normalizeDescription(value: string) {
  return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

function slugify(value: string) {
  return normalizeDescription(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'meal'
}

function historyMealId(description: string) {
  return `history-${slugify(description)}`
}

function categoryForHistorySelection(index: number): MealCategory {
  if (index === 0) return 'breakfast'
  if (index <= 2) return 'lunchDinner'
  return 'lowCalorie'
}

function categoryFromText(value: string): MealCategory | null {
  const normalized = normalizeDescription(value).replace(/[/:]/g, ' ')
  if (/\bbreakfast\b/.test(normalized)) return 'breakfast'
  if (/\blow\s*calorie\b|\blow\s*cal\b/.test(normalized)) return 'lowCalorie'
  if (/\blunch\b|\bdinner\b|\blunch\s*dinner\b/.test(normalized)) return 'lunchDinner'
  return null
}

function cleanImportedMealName(value: string) {
  return value.replace(/^[-•*\d.)\s]+/, '').trim()
}

function parseMealImportText(value: string) {
  const entries: ImportMealEntry[] = []
  const unclear: string[] = []
  let currentCategory: MealCategory | null = null

  for (const rawLine of value.split(/\r?\n/)) {
    const line = cleanImportedMealName(rawLine)
    if (!line) continue

    const [possibleCategory, ...rest] = line.split(':')
    const inlineCategory = rest.length > 0 ? categoryFromText(possibleCategory) : null
    const lineCategory = categoryFromText(line)

    if (inlineCategory) {
      const description = cleanImportedMealName(rest.join(':'))
      currentCategory = inlineCategory
      if (description) entries.push({ description, category: inlineCategory })
      continue
    }

    if (lineCategory && normalizeDescription(line).replace(/[^a-z]/g, '') === normalizeDescription(categoryLabels[lineCategory]).replace(/[^a-z]/g, '')) {
      currentCategory = lineCategory
      continue
    }

    if (currentCategory) {
      entries.push({ description: line, category: currentCategory })
    } else {
      unclear.push(line)
    }
  }

  return { entries, unclear }
}

function addDays(date: Date, days: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

function toIsoDate(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function parseIsoDate(value: string) {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function formatWeek(value: string) {
  return parseIsoDate(value).toLocaleDateString(undefined, {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

function formatWeekHeading(value: string) {
  return parseIsoDate(value).toLocaleDateString(undefined, {
    month: 'long',
    day: 'numeric',
  })
}

function formatFriendlyDate(value: string) {
  const date = parseIsoDate(value)
  const day = date.getDate()
  const suffix = day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th'
  return `${date.toLocaleDateString(undefined, { month: 'long' })} ${day}${suffix}`
}

function formatLastOrdered(value: string) {
  return value.match(/^\d{4}-\d{2}-\d{2}$/) ? formatWeek(value) : value
}

function latestOrderedDate(a: string, b: string) {
  const aIsDate = a.match(/^\d{4}-\d{2}-\d{2}$/)
  const bIsDate = b.match(/^\d{4}-\d{2}-\d{2}$/)

  if (!aIsDate) return b
  if (!bIsDate) return a
  return a > b ? a : b
}

function sundayForDate(date: Date) {
  return toIsoDate(addDays(date, -date.getDay()))
}

function weeksBetween(a: string, b: string) {
  return Math.round((parseIsoDate(b).getTime() - parseIsoDate(a).getTime()) / (7 * 24 * 60 * 60 * 1000))
}

function weekRotationOffset(weekOf: string, category: MealCategory, groupSize: number) {
  if (groupSize <= 1) return 0
  const days = Math.round(parseIsoDate(weekOf).getTime() / (24 * 60 * 60 * 1000))
  const categoryOffset = category === 'breakfast' ? 1 : category === 'lunchDinner' ? 3 : 5
  return Math.abs(days + categoryOffset) % groupSize
}

function rotateMeals(meals: Meal[], offset: number) {
  if (offset === 0) return meals
  return [...meals.slice(offset), ...meals.slice(0, offset)]
}

function StarRating({ label, value, onChange }: { label: string; value: number | null; onChange: (rating: number) => void }) {
  return (
    <div className="star-rating" aria-label={`${label} rating`}>
      <span>{label}</span>
      <div>
        {[1, 2, 3, 4, 5].map((rating) => (
          <button
            type="button"
            className={value !== null && rating <= value ? 'star active-star' : 'star'}
            onClick={() => onChange(rating)}
            aria-label={`${label} ${rating} star${rating === 1 ? '' : 's'}`}
            key={rating}
          >
            ★
          </button>
        ))}
      </div>
    </div>
  )
}

function selectedCount(meals: Meal[], selectedMealIds: string[], category: MealCategory) {
  return meals.filter((meal) => meal.category === category && selectedMealIds.includes(meal.id)).length
}

function defaultQuantityForMeal(meal: Meal, selectedMeals: Meal[]) {
  if (meal.category === 'breakfast') return { david: 5, lynn: 5 }

  const index = selectedMeals
    .filter((selectedMeal) => selectedMeal.category !== 'breakfast')
    .findIndex((selectedMeal) => selectedMeal.id === meal.id)

  const defaultQty = [3, 3, 2, 2][index] ?? 2
  return { david: defaultQty, lynn: defaultQty }
}

function buildDescriptionMap(meals: Meal[]) {
  return new Map(meals.map((meal) => [normalizeDescription(meal.description), meal]))
}

function mergeWeeklySelections(base: WeeklySelection, incoming: WeeklySelection): WeeklySelection {
  const selectionsByDescription = new Map(base.selections.map((selection) => [normalizeDescription(selection.description), selection]))

  for (const selection of incoming.selections) {
    const key = normalizeDescription(selection.description)
    const existingSelection = selectionsByDescription.get(key)

    selectionsByDescription.set(key, existingSelection ? {
      ...existingSelection,
      ...selection,
      notesForChef: selection.notesForChef || existingSelection.notesForChef,
      comments: selection.comments || existingSelection.comments,
    } : selection)
  }

  return {
    weekOf: base.weekOf,
    submittedAt: base.submittedAt > incoming.submittedAt ? base.submittedAt : incoming.submittedAt,
    extraSmall: incoming.extraSmall ?? base.extraSmall,
    extraLarge: incoming.extraLarge ?? base.extraLarge,
    selections: Array.from(selectionsByDescription.values()),
  }
}

function App() {
  const [storedData, setStoredData] = useState(loadStoredData)
  const initialReviewWeekOf = storedData.resumeReviewWeekOf && storedData.selectionDrafts[storedData.resumeReviewWeekOf]
    ? storedData.resumeReviewWeekOf
    : ''
  const initialReviewDraft = initialReviewWeekOf ? storedData.selectionDrafts[initialReviewWeekOf] : undefined
  const [screen, setScreen] = useState<Screen>(initialReviewDraft ? 'review' : 'home')
  const [selectedWeekOf, setSelectedWeekOf] = useState(initialReviewWeekOf)
  const [selectedMealIds, setSelectedMealIds] = useState<string[]>(initialReviewDraft?.selectedMealIds ?? [])
  const [optionMode, setOptionMode] = useState<'recommended' | 'more' | 'all'>('recommended')
  const [quantities, setQuantities] = useState<Quantities>(initialReviewDraft?.quantities ?? {})
  const [chefNotes, setChefNotes] = useState<ChefNotes>(initialReviewDraft?.chefNotes ?? {})
  const [extraSmall, setExtraSmall] = useState(initialReviewDraft?.extraSmall ?? 2)
  const [extraLarge, setExtraLarge] = useState(initialReviewDraft?.extraLarge ?? 2)
  const [generatedEmail, setGeneratedEmail] = useState('')
  const [approved, setApproved] = useState(false)
  const [chefEmailOpened, setChefEmailOpened] = useState(false)
  const [commentDrafts, setCommentDrafts] = useState<Record<string, { author: string; text: string }>>({})
  const [editingCommentIds, setEditingCommentIds] = useState<string[]>([])
  const [commentEditDrafts, setCommentEditDrafts] = useState<Record<string, { author: string; text: string }>>({})
  const [ratingDrafts, setRatingDrafts] = useState<RatingDrafts>({})
  const [activeRatingWeekOf, setActiveRatingWeekOf] = useState('')
  const [historyView, setHistoryView] = useState<HistoryView>('card')
  const [newMealDraft, setNewMealDraft] = useState<NewMealDraft>({ category: 'breakfast', description: '' })
  const [showAddMeal, setShowAddMeal] = useState(false)
  const [mealSearch, setMealSearch] = useState('')
  const [editingMealIds, setEditingMealIds] = useState<string[]>([])
  const [importMealDraft, setImportMealDraft] = useState<ImportMealDraft>({ text: '' })
  const [importMessage, setImportMessage] = useState('')
  const [starFilter, setStarFilter] = useState(0)
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [statusFilter, setStatusFilter] = useState<MealStatus | 'all'>('all')
  const [categoryFilter, setCategoryFilter] = useState<MealCategoryFilter>('all')
  const [menuView, setMenuView] = useState<MenuView>(() => (
    typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches ? 'table' : 'block'
  ))
  const [tableSort, setTableSort] = useState<{ key: TableSortKey; direction: 'asc' | 'desc' }>({ key: 'description', direction: 'asc' })
  const [selectionTrayOpen, setSelectionTrayOpen] = useState(true)

  const baseAndCustomMeals = [...baseMeals, ...storedData.customMeals]
    .filter((meal) => !storedData.deletedMealIds.includes(meal.id))
  const baseAndCustomByDescription = buildDescriptionMap(baseAndCustomMeals)
  const historyOptionMealMap = new Map<string, Meal>()
  const importedOrderStats = new Map<string, { lastOrderedDate: string; timesOrdered: number }>()

  for (const week of importedWeeklySelections) {
    week.selections.forEach((selection, index) => {
      const selectionKey = `${selection.description}-`
      const description = storedData.unmatchedEdits[selectionKey] ?? selection.description
      const id = historyMealId(selection.description)
      const orderKey = normalizeDescription(description)
      const orderStats = importedOrderStats.get(orderKey)

      importedOrderStats.set(orderKey, {
        lastOrderedDate: orderStats ? latestOrderedDate(orderStats.lastOrderedDate, week.weekOf) : week.weekOf,
        timesOrdered: (orderStats?.timesOrdered ?? 0) + 1,
      })

      if (storedData.deletedMealIds.includes(id) || baseAndCustomByDescription.has(normalizeDescription(description))) return

      const existingMeal = historyOptionMealMap.get(id)
      const comments = [existingMeal?.comments, selection.comments]
        .filter((comment): comment is string => Boolean(comment?.trim()))
        .filter((comment, index, allComments) => allComments.indexOf(comment) === index)
        .join('\n')

      historyOptionMealMap.set(id, {
        id,
        category: existingMeal?.category ?? categoryForHistorySelection(index),
        description: existingMeal?.description ?? description,
        davidRating: existingMeal?.davidRating ?? null,
        lynnRating: existingMeal?.lynnRating ?? null,
        status: 'ordered',
        comments,
        recommendedBecause: 'Imported from current and previous selections.',
        lastOrderedDate: existingMeal && existingMeal.lastOrderedDate > week.weekOf ? existingMeal.lastOrderedDate : week.weekOf,
        timesOrdered: (existingMeal?.timesOrdered ?? 0) + 1,
        davidNote: existingMeal?.davidNote ?? '',
        lynnNote: existingMeal?.lynnNote ?? '',
      })
    })
  }

  const meals = [...baseAndCustomMeals, ...historyOptionMealMap.values()]
    .map((meal): Meal => {
      const mergedMeal: Meal = { ...meal, ...storedData.mealOverrides[meal.id] }
      const orderStats = importedOrderStats.get(normalizeDescription(mergedMeal.description))

      if (!orderStats) return mergedMeal

      const status: MealStatus = mergedMeal.status === 'favorite' || mergedMeal.status === 'doNotOrderAgain' ? mergedMeal.status : 'ordered'

      return {
        ...mergedMeal,
        status,
        recommendedBecause: 'Ordered before and available in the Natanya menu.',
        lastOrderedDate: latestOrderedDate(mergedMeal.lastOrderedDate, orderStats.lastOrderedDate),
        timesOrdered: Math.max(mergedMeal.timesOrdered, orderStats.timesOrdered),
      }
    })
  const mealById = new Map(meals.map((meal) => [meal.id, meal]))
  const mealByDescription = buildDescriptionMap(meals)
  const importedWeeks: WeeklySelection[] = importedWeeklySelections.map((week) => ({
    ...week,
    selections: week.selections.map((selection) => ({
      ...selection,
      mealId: mealByDescription.get(normalizeDescription(selection.description))?.id ?? mealById.get(historyMealId(selection.description))?.id,
    })),
  }))
  const submittedWeeksByDate = new Map<string, WeeklySelection>()
  for (const week of importedWeeks) submittedWeeksByDate.set(week.weekOf, week)
  for (const week of storedData.submittedWeeks) {
    const importedWeek = submittedWeeksByDate.get(week.weekOf)
    submittedWeeksByDate.set(week.weekOf, importedWeek ? mergeWeeklySelections(importedWeek, week) : week)
  }
  const allSubmittedWeeks = Array.from(submittedWeeksByDate.values()).sort((a, b) => b.weekOf.localeCompare(a.weekOf))
  const today = new Date()
  const submittedWeekSet = new Set(allSubmittedWeeks.map((week) => week.weekOf))
  const completedWeekSet = new Set(allSubmittedWeeks.map((week) => week.weekOf))
  for (const [weekOf, draft] of Object.entries(storedData.selectionDrafts)) {
    const draftMeals = draft.selectedMealIds.map((id) => mealById.get(id)).filter((meal): meal is Meal => Boolean(meal))
    const draftIsComplete = draft.selectedMealIds.length === 5
      && draftMeals.length === 5
      && draftMeals.every((meal) => !isMealArchivedForSelection(meal, weekOf))
      && draftMeals.filter((meal) => meal.category === 'breakfast').length === 1
      && draftMeals.filter((meal) => meal.category !== 'breakfast').length === 4
    if (draftIsComplete) completedWeekSet.add(weekOf)
  }
  const currentWeekOf = sundayForDate(today)
  const saturdayTargetWeek = today.getDay() === 6 ? toIsoDate(addDays(today, 8)) : null
  const showSaturdaySelectPrompt = saturdayTargetWeek ? !completedWeekSet.has(saturdayTargetWeek) : false
  const currentWeekSelection = allSubmittedWeeks.find((week) => week.weekOf === currentWeekOf)

  const selectedMeals = selectedMealIds.map((id) => mealById.get(id)).filter((meal): meal is Meal => Boolean(meal))
  const selectedBreakfastCount = selectedMeals.filter((meal) => meal.category === 'breakfast').length
  const selectedMainCount = selectedMeals.filter((meal) => meal.category !== 'breakfast').length
  const selectionIsComplete = selectedMealIds.length === 5
    && selectedBreakfastCount === 1
    && selectedMainCount === 4
    && selectedMeals.every((meal) => !isMealArchivedForSelection(meal))

  useEffect(() => {
    if (!selectedWeekOf || (screen !== 'pick' && screen !== 'review')) return

    const draft: SelectionDraft = {
      selectedMealIds,
      quantities,
      chefNotes,
      extraSmall,
      extraLarge,
    }

    setStoredData((current) => {
      const currentDraft = current.selectionDrafts[selectedWeekOf]
      if (JSON.stringify(currentDraft) === JSON.stringify(draft)) return current

      const next = {
        ...current,
        selectionDrafts: {
          ...current.selectionDrafts,
          [selectedWeekOf]: draft,
        },
      }
      saveStoredData(next)
      return next
    })
  }, [chefNotes, extraLarge, extraSmall, quantities, screen, selectedMealIds, selectedWeekOf])

  function persist(next: StoredAppData) {
    setStoredData(next)
    saveStoredData(next)
  }

  function commentsForMeal(meal: Meal) {
    const importedComment = meal.comments.trim()
      ? [{ id: `${meal.id}-imported`, author: 'Imported', date: meal.lastOrderedDate, text: meal.comments.trim() }]
      : []
    const historicalComments = importedWeeklySelections.flatMap((week) =>
      week.selections
        .filter((selection) => historyMealId(selection.description) === meal.id)
        .filter((selection) => selection.comments.trim())
        .map((selection) => ({
          id: `${meal.id}-${week.weekOf}-${slugify(selection.comments)}`,
          author: 'Imported',
          date: week.weekOf,
          text: selection.comments.trim(),
        })),
    )

    return [...(storedData.mealComments[meal.id] ?? []), ...historicalComments, ...importedComment]
      .filter((comment) => !storedData.deletedCommentIds.includes(comment.id))
      .map((comment) => ({ ...comment, ...storedData.editedComments[comment.id] }))
      .filter((comment) => comment.text.trim())
      .filter((comment, index, comments) => comments.findIndex((item) => item.date === comment.date && item.text === comment.text) === index)
      .sort((a, b) => b.date.localeCompare(a.date))
  }

  function orderedDatesForMeal(meal: Meal) {
    return importedWeeklySelections
      .filter((week) => week.selections.some((selection) => historyMealId(selection.description) === meal.id))
      .map((week) => week.weekOf)
      .filter((date, index, dates) => dates.indexOf(date) === index)
      .sort((a, b) => b.localeCompare(a))
  }

  function latestCommentForMeal(meal: Meal) {
    return commentsForMeal(meal)[0]
  }

  function feedbackNotesForMeal(meal: Meal) {
    const latestComment = latestCommentForMeal(meal)
    const notes: { author: string; text: string; date?: string }[] = []

    if (latestComment) notes.push({ author: latestComment.author, text: latestComment.text, date: latestComment.date })
    if (meal.lynnNote?.trim()) notes.push({ author: 'Lynn', text: meal.lynnNote.trim() })
    if (meal.davidNote?.trim()) notes.push({ author: 'David', text: meal.davidNote.trim() })

    return notes.filter((note, index) => notes.findIndex((item) => (
      item.author === note.author && normalizeDescription(item.text) === normalizeDescription(note.text)
    )) === index)
  }

  function latestChefNoteForMeal(meal: Meal) {
    for (const week of allSubmittedWeeks) {
      const selection = week.selections.find((item) => (
        item.mealId === meal.id || normalizeDescription(item.description) === normalizeDescription(meal.description)
      ))
      if (selection?.notesForChef.trim()) return selection.notesForChef.trim()
    }
    return ''
  }

  function latestRatingForMeal(meal: Meal, author: 'David' | 'Lynn') {
    const latestDatedRating = ratingsForMeal(meal)
      .filter((rating) => rating.author === author)
      .sort((a, b) => b.weekOf.localeCompare(a.weekOf))[0]

    return latestDatedRating?.rating ?? (author === 'David' ? meal.davidRating : meal.lynnRating)
  }

  function ratingsForMeal(meal: Meal) {
    return storedData.mealRatings[meal.id] ?? []
  }

  function ratingForMealWeek(meal: Meal, author: 'David' | 'Lynn', weekOf: string) {
    return ratingsForMeal(meal).find((rating) => rating.author === author && rating.weekOf === weekOf)?.rating ?? null
  }

  function averageRatingForMeal(meal: Meal) {
    const datedRatings = ratingsForMeal(meal).map((rating) => rating.rating)
    const legacyRatings = [meal.davidRating, meal.lynnRating].filter((rating): rating is number => rating !== null)
    const ratings = datedRatings.length > 0 ? datedRatings : legacyRatings
    if (ratings.length === 0) return null
    return ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length
  }

  function ratingCountForMeal(meal: Meal) {
    const datedCount = ratingsForMeal(meal).length
    if (datedCount > 0) return datedCount
    return [meal.davidRating, meal.lynnRating].filter((rating) => rating !== null).length
  }

  function updateMealRating(meal: Meal, author: 'David' | 'Lynn', rating: number, weekOf = toIsoDate(new Date())) {
    const currentRatings = storedData.mealRatings[meal.id] ?? []
    const nextRating: RatingEntry = {
      id: `${meal.id}-${author}-${weekOf}`,
      mealId: meal.id,
      author,
      weekOf,
      rating,
    }

    persist({
      ...storedData,
      mealRatings: {
        ...storedData.mealRatings,
        [meal.id]: [
          nextRating,
          ...currentRatings.filter((entry) => !(entry.author === author && entry.weekOf === weekOf)),
        ],
      },
      mealOverrides: {
        ...storedData.mealOverrides,
        [meal.id]: {
          ...storedData.mealOverrides[meal.id],
          ...(author === 'David' ? { davidRating: rating } : { lynnRating: rating }),
        },
      },
    })
  }

  function ratingDraftKey(mealId: string, author: 'David' | 'Lynn', weekOf: string) {
    return `${mealId}-${author}-${weekOf}`
  }

  function historySelectionKey(selection: WeeklySelection['selections'][number]) {
    return `${selection.description}-${selection.mealId ?? ''}`
  }

  function missingRatingAuthors(meal: Meal, weekOf: string) {
    return (['David', 'Lynn'] as const).filter((author) => ratingForMealWeek(meal, author, weekOf) === null)
  }

  function draftRatingValue(meal: Meal, author: 'David' | 'Lynn', weekOf: string, savedValue: number | null) {
    const key = ratingDraftKey(meal.id, author, weekOf)
    return Object.prototype.hasOwnProperty.call(ratingDrafts, key) ? ratingDrafts[key] : savedValue
  }

  function setDraftRating(meal: Meal, author: 'David' | 'Lynn', weekOf: string, rating: number) {
    setRatingDrafts((current) => ({ ...current, [ratingDraftKey(meal.id, author, weekOf)]: rating }))
  }

  function clearDraftRating(meal: Meal, author: 'David' | 'Lynn', weekOf: string) {
    setRatingDrafts((current) => ({ ...current, [ratingDraftKey(meal.id, author, weekOf)]: null }))
  }

  function saveDraftRating(meal: Meal, author: 'David' | 'Lynn', weekOf: string, savedValue: number | null) {
    const key = ratingDraftKey(meal.id, author, weekOf)
    const draftValue = Object.prototype.hasOwnProperty.call(ratingDrafts, key) ? ratingDrafts[key] : savedValue
    if (draftValue === null || draftValue === undefined) return

    updateMealRating(meal, author, draftValue, weekOf)
    setRatingDrafts((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  function renderRatingControl(meal: Meal, author: 'David' | 'Lynn', weekOf: string, savedValue: number | null) {
    const draftValue = draftRatingValue(meal, author, weekOf, savedValue)
    const hasDraft = Object.prototype.hasOwnProperty.call(ratingDrafts, ratingDraftKey(meal.id, author, weekOf))

    return (
      <div className="rating-save-row">
        <StarRating label={author} value={draftValue} onChange={(rating) => setDraftRating(meal, author, weekOf, rating)} />
        <button type="button" className="compact-button" onClick={() => saveDraftRating(meal, author, weekOf, savedValue)} disabled={!hasDraft || draftValue === null}>Save rating</button>
        <button type="button" className="secondary-button compact-button" onClick={() => clearDraftRating(meal, author, weekOf)} disabled={draftValue === null}>Clear</button>
      </div>
    )
  }

  function addMealComment(mealId: string, author: string, text: string, date = toIsoDate(new Date())) {
    const trimmed = text.trim()
    if (!trimmed) return

    const comment: CommentEntry = {
      id: `${mealId}-${Date.now()}`,
      author,
      date,
      text: trimmed,
    }

    persist({
      ...storedData,
      mealComments: {
        ...storedData.mealComments,
        [mealId]: [comment, ...(storedData.mealComments[mealId] ?? [])],
      },
    })
  }

  function saveEditedComment(commentId: string, author: string, text: string) {
    const trimmed = text.trim()
    if (!trimmed) return

    persist({
      ...storedData,
      editedComments: {
        ...storedData.editedComments,
        [commentId]: { author, text: trimmed },
      },
    })
    setEditingCommentIds((current) => current.filter((id) => id !== commentId))
  }

  function deleteComment(commentId: string) {
    if (!window.confirm('Delete this comment?')) return

    const nextEditedComments = { ...storedData.editedComments }
    delete nextEditedComments[commentId]

    persist({
      ...storedData,
      editedComments: nextEditedComments,
      deletedCommentIds: Array.from(new Set([...storedData.deletedCommentIds, commentId])),
    })
    setEditingCommentIds((current) => current.filter((id) => id !== commentId))
  }

  function startEditingComment(comment: CommentEntry) {
    setCommentEditDrafts((current) => ({
      ...current,
      [comment.id]: { author: comment.author, text: comment.text },
    }))
    setEditingCommentIds((current) => current.includes(comment.id) ? current : [...current, comment.id])
  }

  function renderCommentEntry(comment: CommentEntry) {
    const isEditing = editingCommentIds.includes(comment.id)
    const draft = commentEditDrafts[comment.id] ?? { author: comment.author, text: comment.text }

    return (
      <div className="comment-entry" key={comment.id}>
        {isEditing ? (
          <div className="comment-edit-form">
            <select value={draft.author} onChange={(event) => setCommentEditDrafts((current) => ({ ...current, [comment.id]: { ...draft, author: event.target.value } }))}>
              <option value="Lynn">Lynn</option>
              <option value="David">David</option>
              <option value="Imported">Imported</option>
            </select>
            <input value={draft.text} onChange={(event) => setCommentEditDrafts((current) => ({ ...current, [comment.id]: { ...draft, text: event.target.value } }))} />
            <div className="comment-actions">
              <button type="button" className="compact-button" onClick={() => saveEditedComment(comment.id, draft.author, draft.text)}>Save</button>
              <button type="button" className="secondary-button compact-button" onClick={() => setEditingCommentIds((current) => current.filter((id) => id !== comment.id))}>Cancel</button>
            </div>
          </div>
        ) : (
          <>
            <p>{comment.text}</p>
            <span>{comment.author} · {formatLastOrdered(comment.date)}</span>
            <div className="comment-actions">
              <button type="button" className="secondary-button compact-button" onClick={() => startEditingComment(comment)}>Edit</button>
              <button type="button" className="secondary-button compact-button" onClick={() => deleteComment(comment.id)}>Delete</button>
            </div>
          </>
        )}
      </div>
    )
  }

  function updateUnmatchedDescription(key: string, value: string) {
    persist({
      ...storedData,
      unmatchedEdits: {
        ...storedData.unmatchedEdits,
        [key]: value,
      },
    })
  }

  function upcomingUnsubmittedWeeks() {
    const weeks: string[] = []
    let cursor = parseIsoDate(sundayForDate(today))

    while (weeks.length < 3) {
      const iso = toIsoDate(cursor)
      if (!submittedWeekSet.has(iso)) weeks.push(iso)
      cursor = addDays(cursor, 7)
    }

    return weeks
  }

  function startWeekSelection(weekOf: string) {
    const draft = storedData.selectionDrafts[weekOf]
    const availableSelectedMealIds = (draft?.selectedMealIds ?? []).filter((mealId) => {
      const meal = mealById.get(mealId)
      return meal && !isMealArchivedForSelection(meal, weekOf)
    })
    setSelectedWeekOf(weekOf)
    setSelectedMealIds(availableSelectedMealIds)
    setQuantities(draft?.quantities ?? {})
    setChefNotes(draft?.chefNotes ?? {})
    setExtraSmall(draft?.extraSmall ?? 2)
    setExtraLarge(draft?.extraLarge ?? 2)
    setGeneratedEmail('')
    setApproved(false)
    setChefEmailOpened(false)
    setOptionMode('recommended')
    setScreen('pick')
  }

  function openAllOptions(showImporter = false) {
    const [weekOf] = upcomingUnsubmittedWeeks()
    startWeekSelection(weekOf)
    setOptionMode('all')
    setShowAddMeal(showImporter)
  }

  function updateMealOverride(mealId: string, updates: Partial<Meal>) {
    persist({
      ...storedData,
      mealOverrides: {
        ...storedData.mealOverrides,
        [mealId]: {
          ...storedData.mealOverrides[mealId],
          ...updates,
        },
      },
    })
  }

  function updateMealCard(meal: Meal, updates: Partial<Meal>) {
    let nextUnmatchedEdits = storedData.unmatchedEdits

    if (updates.description !== undefined && meal.id.startsWith('history-')) {
      const originalDescription = meal.id.replace(/^history-/, '')
      const importedSelection = importedWeeklySelections
        .flatMap((week) => week.selections)
        .find((selection) => slugify(selection.description) === originalDescription)

      if (importedSelection) {
        nextUnmatchedEdits = {
          ...storedData.unmatchedEdits,
          [`${importedSelection.description}-`]: updates.description,
        }
      }
    }

    persist({
      ...storedData,
      unmatchedEdits: nextUnmatchedEdits,
      mealOverrides: {
        ...storedData.mealOverrides,
        [meal.id]: {
          ...storedData.mealOverrides[meal.id],
          ...updates,
        },
      },
    })
  }

  function addCustomMeal() {
    const description = newMealDraft.description.trim()
    if (!description) return

    const baseId = `custom-${newMealDraft.category}-${slugify(description)}`
    const existingIds = new Set([...baseMeals, ...storedData.customMeals].map((meal) => meal.id))
    const id = existingIds.has(baseId) ? `${baseId}-${Date.now()}` : baseId
    const customMeal: Meal = {
      id,
      category: newMealDraft.category,
      description,
      davidRating: null,
      lynnRating: null,
      status: 'notOrdered',
      comments: '',
      recommendedBecause: 'Added manually to the menu.',
      lastOrderedDate: 'Never',
      timesOrdered: 0,
      davidNote: '',
      lynnNote: '',
    }

    persist({
      ...storedData,
      customMeals: [...storedData.customMeals, customMeal],
      deletedMealIds: storedData.deletedMealIds.filter((mealId) => mealId !== id),
    })
    setNewMealDraft((current) => ({ ...current, description: '' }))
    setShowAddMeal(false)
  }

  function buildCustomMealsFromEntries(mealEntries: ImportMealEntry[]) {
    const existingDescriptions = new Set([...baseMeals, ...storedData.customMeals].map((meal) => normalizeDescription(meal.description)))
    const existingIds = new Set([...baseMeals, ...storedData.customMeals].map((meal) => meal.id))
    const importedMeals: Meal[] = []

    for (const mealEntry of mealEntries) {
      const description = mealEntry.description.trim()
      if (!description || existingDescriptions.has(normalizeDescription(description))) continue

      const baseId = `custom-${mealEntry.category}-${slugify(description)}`
      const id = existingIds.has(baseId) ? `${baseId}-${Date.now()}-${importedMeals.length}` : baseId
      existingDescriptions.add(normalizeDescription(description))
      existingIds.add(id)
      importedMeals.push({
        id,
        category: mealEntry.category,
        description,
        davidRating: null,
        lynnRating: null,
        status: 'notOrdered',
        comments: '',
        recommendedBecause: 'Imported into the menu.',
        lastOrderedDate: 'Never',
        timesOrdered: 0,
        davidNote: '',
        lynnNote: '',
      })
    }

    return importedMeals
  }

  function importMealsFromEntries(mealEntries: ImportMealEntry[], unclear: string[]) {
    const importedMeals = buildCustomMealsFromEntries(mealEntries)
    if (importedMeals.length === 0) {
      setImportMessage(unclear.length > 0 ? `No meals imported. Missing or unclear category: ${unclear.join('; ')}` : 'No new meals found to import.')
      return
    }

    persist({
      ...storedData,
      customMeals: [...storedData.customMeals, ...importedMeals],
      deletedMealIds: storedData.deletedMealIds.filter((mealId) => !importedMeals.some((meal) => meal.id === mealId)),
    })
    setImportMealDraft((current) => ({ ...current, text: '' }))
    setImportMessage([
      `Imported ${importedMeals.length} meal${importedMeals.length === 1 ? '' : 's'}.`,
      unclear.length > 0 ? `Missing or unclear category: ${unclear.join('; ')}` : '',
    ].filter(Boolean).join(' '))
  }

  function importPastedMeals() {
    const parsedImport = parseMealImportText(importMealDraft.text)
    importMealsFromEntries(parsedImport.entries, parsedImport.unclear)
  }

  async function importSpreadsheet(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return

    const data = await file.arrayBuffer()
    const workbook = XLSX.read(data)
    const worksheet = workbook.Sheets[workbook.SheetNames[0]]
    const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1 })
    const entries: ImportMealEntry[] = []
    const unclear: string[] = []
    let currentCategory: MealCategory | null = null

    for (const row of rows) {
      const cells = row.map((cell) => String(cell ?? '').trim()).filter(Boolean)
      if (cells.length === 0) continue
      if (cells.every((cell) => ['meal', 'meal name', 'category'].includes(normalizeDescription(cell)))) continue

      const rowCategory = cells.map(categoryFromText).find((category): category is MealCategory => Boolean(category))
      const description = cells.find((cell) => !categoryFromText(cell)) ?? ''

      if (rowCategory && !description) {
        currentCategory = rowCategory
        continue
      }

      if (!description) continue
      if (rowCategory) {
        currentCategory = rowCategory
        entries.push({ description, category: rowCategory })
      } else if (currentCategory) {
        entries.push({ description, category: currentCategory })
      } else {
        unclear.push(description)
      }
    }

    importMealsFromEntries(entries, unclear)
    event.target.value = ''
  }

  function deleteMeal(meal: Meal) {
    if (!window.confirm(`Delete "${meal.description}"?`)) return
    if (!window.confirm('This will remove the whole meal card from options. Delete it permanently?')) return

    const nextOverrides = { ...storedData.mealOverrides }
    delete nextOverrides[meal.id]
    const isCustomMeal = storedData.customMeals.some((customMeal) => customMeal.id === meal.id)

    persist({
      ...storedData,
      mealOverrides: nextOverrides,
      customMeals: storedData.customMeals.filter((customMeal) => customMeal.id !== meal.id),
      deletedMealIds: isCustomMeal
        ? storedData.deletedMealIds
        : Array.from(new Set([...storedData.deletedMealIds, meal.id])),
    })
    setEditingMealIds((current) => current.filter((mealId) => mealId !== meal.id))
    setSelectedMealIds((current) => current.filter((mealId) => mealId !== meal.id))
    setQuantities((current) => {
      const next = { ...current }
      delete next[meal.id]
      return next
    })
    setChefNotes((current) => {
      const next = { ...current }
      delete next[meal.id]
      return next
    })
  }

  function recommendationScore(meal: Meal) {
    if (meal.status === 'doNotOrderAgain') return -1

    const avg = averageRatingForMeal(meal)
    const lastOrderedWeeksAgo = meal.lastOrderedDate.match(/^\d{4}-\d{2}-\d{2}$/)
      ? weeksBetween(meal.lastOrderedDate, selectedWeekOf || currentWeekOf)
      : Number.POSITIVE_INFINITY

    if (meal.timesOrdered === 0 || meal.status === 'notOrdered') return 100
    if (avg !== null && avg >= 5 && lastOrderedWeeksAgo >= 2) return 92
    if (avg !== null && avg >= 4 && lastOrderedWeeksAgo >= 3) return 86
    if (meal.status === 'favorite' && lastOrderedWeeksAgo >= 2) return 82
    if (lastOrderedWeeksAgo >= 4) return 56
    return 25 - Math.max(0, 4 - lastOrderedWeeksAgo)
  }

  function recommendationReason(meal: Meal) {
    const avg = averageRatingForMeal(meal)
    const lastOrderedWeeksAgo = meal.lastOrderedDate.match(/^\d{4}-\d{2}-\d{2}$/)
      ? weeksBetween(meal.lastOrderedDate, selectedWeekOf || currentWeekOf)
      : Number.POSITIVE_INFINITY

    if (meal.status === 'doNotOrderAgain') return 'Marked do not order again; shown only in All options.'
    if (meal.timesOrdered === 0 || meal.status === 'notOrdered') return 'Never ordered from the current menu.'
    if (avg !== null && avg >= 5 && lastOrderedWeeksAgo >= 2) return '5-star meal and not ordered in the past two weeks.'
    if (avg !== null && avg >= 4 && lastOrderedWeeksAgo >= 3) return '4-star meal and not ordered in the past three weeks.'
    if (meal.status === 'favorite') return 'Marked as a favorite from review history.'
    return 'Previously ordered and not too recent.'
  }

  function sortedMealsForCategory(category: MealCategory) {
    const sortedMeals = meals
      .filter((meal) => meal.category === category)
      .filter((meal) => !isMealArchivedForSelection(meal))
      .filter((meal) => optionMode === 'all' || meal.status !== 'doNotOrderAgain')
      .sort((a, b) => {
        const scoreDiff = recommendationScore(b) - recommendationScore(a)
        if (scoreDiff !== 0) return scoreDiff
        return a.description.localeCompare(b.description)
      })

    if (optionMode === 'all') return sortedMeals

    const rotatedMeals: Meal[] = []
    for (let index = 0; index < sortedMeals.length;) {
      const score = recommendationScore(sortedMeals[index])
      const group = sortedMeals.slice(index).filter((meal) => recommendationScore(meal) === score)
      const offset = weekRotationOffset(selectedWeekOf || currentWeekOf, category, group.length)
      rotatedMeals.push(...rotateMeals(group, offset))
      index += group.length
    }

    return rotatedMeals
  }

  function visibleMealsForCategory(category: MealCategory) {
    if (!categoryMatchesFilter(category)) return []
    const searchTerm = optionMode === 'all' || menuView === 'table' ? normalizeDescription(mealSearch) : ''
    const categoryMeals = sortedMealsForCategory(category).filter((meal) =>
      (!searchTerm || (menuView === 'table' ? tableSearchText(meal).includes(searchTerm) : normalizeDescription(meal.description).includes(searchTerm)))
      && (optionMode !== 'all' || starFilter === 0 || (averageRatingForMeal(meal) ?? 0) >= starFilter)
      && (optionMode !== 'all' || !favoritesOnly || meal.status === 'favorite')
      && (optionMode !== 'all' || statusFilter === 'all' || meal.status === statusFilter),
    )
    if (optionMode === 'all') return categoryMeals
    if (optionMode === 'more') return categoryMeals.slice(0, 12)
    return categoryMeals.slice(0, 4)
  }

  function tableSearchText(meal: Meal) {
    const feedbackNotes = feedbackNotesForMeal(meal)
    const chefNote = chefNotes[meal.id]?.trim() || latestChefNoteForMeal(meal)
    const lynnRating = latestRatingForMeal(meal, 'Lynn')
    const davidRating = latestRatingForMeal(meal, 'David')

    return normalizeDescription([
      meal.description,
      statusLabels[meal.status],
      categoryLabels[meal.category],
      meal.expiresAt ? `Expires ${meal.expiresAt} ${formatWeek(meal.expiresAt)}` : 'No expiration',
      meal.lastOrderedDate,
      formatLastOrdered(meal.lastOrderedDate),
      String(meal.timesOrdered),
      feedbackNotes.length > 0 ? feedbackNotes.map((note) => `${note.author} ${note.text}`).join(' ') : 'No feedback',
      chefNote || 'No notes',
      lynnRating === null ? '' : `${lynnRating} ${lynnRating}/5`,
      davidRating === null ? '' : `${davidRating} ${davidRating}/5`,
      recommendationReason(meal),
    ].join(' '))
  }

  function tableSortValue(meal: Meal, key: TableSortKey): string | number {
    if (key === 'description') return normalizeDescription(meal.description)
    if (key === 'status') return statusLabels[meal.status]
    if (key === 'category') return categoryLabels[meal.category]
    if (key === 'expiresAt') return meal.expiresAt ?? ''
    if (key === 'lastOrderedDate') return meal.lastOrderedDate.match(/^\d{4}-\d{2}-\d{2}$/) ? meal.lastOrderedDate : ''
    if (key === 'timesOrdered') return meal.timesOrdered
    if (key === 'feedback') return normalizeDescription(feedbackNotesForMeal(meal).map((note) => note.text).join(' '))
    if (key === 'chefNotes') return normalizeDescription(chefNotes[meal.id]?.trim() || latestChefNoteForMeal(meal))
    if (key === 'lynnRating') return latestRatingForMeal(meal, 'Lynn') ?? -1
    return latestRatingForMeal(meal, 'David') ?? -1
  }

  function sortedTableMeals(tableMeals: Meal[]) {
    const direction = tableSort.direction === 'asc' ? 1 : -1

    return [...tableMeals].sort((a, b) => {
      const aValue = tableSortValue(a, tableSort.key)
      const bValue = tableSortValue(b, tableSort.key)
      const comparison = typeof aValue === 'number' && typeof bValue === 'number'
        ? aValue - bValue
        : String(aValue).localeCompare(String(bValue))

      return comparison === 0 ? a.description.localeCompare(b.description) : comparison * direction
    })
  }

  function updateTableSort(key: TableSortKey) {
    setTableSort((current) => current.key === key
      ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
      : { key, direction: 'asc' })
  }

  function clearMealFilters() {
    setMealSearch('')
    setStarFilter(0)
    setStatusFilter('all')
    setFavoritesOnly(false)
    setCategoryFilter('all')
  }

  function categoryMatchesFilter(category: MealCategory) {
    if (categoryFilter === 'all') return true
    if (categoryFilter === 'main') return category !== 'breakfast'
    return category === categoryFilter
  }

  function toggleCategoryFilter(filter: Exclude<MealCategoryFilter, 'all'>) {
    setCategoryFilter((current) => current === filter ? 'all' : filter)
  }

  function isMealArchivedForSelection(meal: Meal, weekOf = selectedWeekOf || currentWeekOf) {
    if (!meal.expiresAt) return false
    return toIsoDate(today) > meal.expiresAt || weekOf > meal.expiresAt
  }

  function isMealNearExpiration(meal: Meal, weekOf = selectedWeekOf || currentWeekOf) {
    if (!meal.expiresAt || isMealArchivedForSelection(meal, weekOf)) return false
    const currentDate = toIsoDate(today)
    const referenceDate = weekOf > currentDate ? weekOf : currentDate
    const daysUntilExpiration = Math.round((parseIsoDate(meal.expiresAt).getTime() - parseIsoDate(referenceDate).getTime()) / (24 * 60 * 60 * 1000))
    return daysUntilExpiration >= 0 && daysUntilExpiration <= 14
  }

  function selectionDisabled(meal: Meal) {
    if (selectedMealIds.includes(meal.id)) return false
    if (selectedMealIds.length >= 5) return true
    if (meal.category === 'breakfast') return selectedCount(meals, selectedMealIds, 'breakfast') >= 1

    return selectedMeals.filter((selectedMeal) => selectedMeal.category !== 'breakfast').length >= 4
  }

  function toggleMeal(meal: Meal) {
    const isSelected = selectedMealIds.includes(meal.id)
    if (isSelected) {
      setSelectedMealIds((current) => current.filter((id) => id !== meal.id))
      setQuantities((current) => {
        const next = { ...current }
        delete next[meal.id]
        return next
      })
      setChefNotes((current) => {
        const next = { ...current }
        delete next[meal.id]
        return next
      })
      return
    }

    if (selectionDisabled(meal)) return
    setSelectedMealIds((current) => [...current, meal.id])
  }

  function getQuantity(meal: Meal) {
    return quantities[meal.id] ?? defaultQuantityForMeal(meal, selectedMeals)
  }

  function weekIncludesMeal(week: WeeklySelection, meal: Meal) {
    return week.selections.some((selection) => (
      selection.mealId === meal.id || normalizeDescription(selection.description) === normalizeDescription(meal.description)
    ))
  }

  function updateQuantity(meal: Meal, person: 'david' | 'lynn', value: number) {
    const currentQty = getQuantity(meal)
    setQuantities((current) => ({
      ...current,
      [meal.id]: {
        ...currentQty,
        [person]: Number.isNaN(value) ? 0 : Math.max(0, value),
      },
    }))
  }

  function buildChefEmail() {
    const extraLine = `${extraSmall} additional small and ${extraLarge} additional large`
    const mealLines = selectedMeals.map((meal) => {
      const qty = getQuantity(meal)
      const note = chefNotes[meal.id]?.trim()
      return `${meal.description} D${qty.david}-L${qty.lynn}${note ? `\nNotes for Chef: ${note}` : ''}`
    })

    return `Week of ${formatWeek(selectedWeekOf)}\n${extraLine}\n\nFinalized Menu\n\n${mealLines.join('\n')}`
  }

  const chefEmail = generatedEmail || (selectedWeekOf ? buildChefEmail() : '')

  function saveSelectedWeek() {
    const currentDate = toIsoDate(new Date())
    const hasExpiredSelection = selectedMeals.some((meal) => meal.expiresAt && (currentDate > meal.expiresAt || selectedWeekOf > meal.expiresAt))
    if (!selectionIsComplete || hasExpiredSelection) return ''

    const submittedWeek: WeeklySelection = {
      weekOf: selectedWeekOf,
      submittedAt: toIsoDate(new Date()),
      extraSmall,
      extraLarge,
      selections: selectedMeals.map((meal) => {
        const qty = getQuantity(meal)
        return {
          mealId: meal.id,
          description: meal.description,
          davidQuantity: qty.david,
          lynnQuantity: qty.lynn,
          notesForChef: chefNotes[meal.id]?.trim() ?? '',
          comments: meal.comments,
        }
      }),
    }

    const existingWeek = allSubmittedWeeks.find((week) => week.weekOf === selectedWeekOf)
    const nextOverrides = { ...storedData.mealOverrides }
    for (const meal of selectedMeals) {
      const status = meal.status === 'favorite' || meal.status === 'doNotOrderAgain' ? meal.status : 'ordered'
      const alreadyOrderedThisWeek = existingWeek ? weekIncludesMeal(existingWeek, meal) : false
      nextOverrides[meal.id] = {
        ...nextOverrides[meal.id],
        status,
        lastOrderedDate: latestOrderedDate(meal.lastOrderedDate, selectedWeekOf),
        timesOrdered: alreadyOrderedThisWeek ? meal.timesOrdered : meal.timesOrdered + 1,
      }
    }

    const submittedWeeks = [
      submittedWeek,
      ...storedData.submittedWeeks.filter((week) => week.weekOf !== selectedWeekOf),
    ]
    const nextSelectionDrafts = { ...storedData.selectionDrafts }
    delete nextSelectionDrafts[selectedWeekOf]

    persist({ ...storedData, submittedWeeks, selectionDrafts: nextSelectionDrafts, mealOverrides: nextOverrides })
    return buildChefEmail()
  }

  function approveAndSave() {
    const emailBody = saveSelectedWeek()
    if (!emailBody) return ''
    setGeneratedEmail(emailBody)
    setApproved(true)
    setChefEmailOpened(false)
    navigator.clipboard?.writeText(emailBody).catch(() => undefined)
    return emailBody
  }

  function openChefEmail() {
    const emailBody = approved ? chefEmail : approveAndSave()
    if (!emailBody) return
    setChefEmailOpened(true)
    const mailto = `mailto:info@uniwellness.life?cc=${encodeURIComponent('dsr13@cox.net')}&subject=${encodeURIComponent(
      `Finalized Menu - Week of ${formatWeek(selectedWeekOf)}`,
    )}&body=${encodeURIComponent(emailBody)}`

    window.location.href = mailto
  }

  function skipWeekAndNotifyChef() {
    if (!selectedWeekOf) return

    const submittedWeek: WeeklySelection = {
      weekOf: selectedWeekOf,
      submittedAt: toIsoDate(new Date()),
      selections: [],
    }

    const nextSelectionDrafts = { ...storedData.selectionDrafts }
    delete nextSelectionDrafts[selectedWeekOf]

    persist({
      ...storedData,
      selectionDrafts: nextSelectionDrafts,
      submittedWeeks: [
        submittedWeek,
        ...storedData.submittedWeeks.filter((week) => week.weekOf !== selectedWeekOf),
      ],
    })

    const nextMealService = toIsoDate(addDays(parseIsoDate(selectedWeekOf), 7))
    const body = `Hi, Chef!\n\nI wanted to let you know that we need to skip meal prep for the week of ${formatFriendlyDate(selectedWeekOf)}.\n\nWe will see you on ${formatFriendlyDate(nextMealService)}.\n\nBest,`
    const mailto = `mailto:info@uniwellness.life?cc=${encodeURIComponent('dsr13@cox.net')}&subject=${encodeURIComponent(
      `Skipping meals - Week of ${formatWeek(selectedWeekOf)}`,
    )}&body=${encodeURIComponent(body)}`

    window.location.href = mailto
    setScreen('home')
  }

  function finishWeekSelection() {
    if (!chefEmailOpened) return
    setScreen('home')
  }

  function formatRatingForEmail(value: number | null) {
    return value === null ? 'Not rated' : `${value}/5`
  }

  function commentsByAuthorForEmail(meal: Meal, author: 'David' | 'Lynn', weekOf: string, selectionKey: string) {
    const comments = commentsForMeal(meal)
      .filter((comment) => comment.date === weekOf)
      .filter((comment) => comment.author === author)
      .map((comment) => comment.text.trim())
      .filter(Boolean)
    const draft = commentDrafts[selectionKey]
    const draftComment = draft?.author === author ? draft.text.trim() : ''
    const allComments = draftComment ? [...comments, draftComment] : comments

    return allComments.length > 0 ? allComments.join('; ') : 'No comment yet'
  }

  function buildChefFeedbackEmail(week: WeeklySelection) {
    const mealLines = week.selections.map((selection) => {
      const meal = selection.mealId ? mealById.get(selection.mealId) : mealByDescription.get(normalizeDescription(selection.description))
      const mealName = meal?.description ?? selection.description
      const selectionKey = historySelectionKey(selection)
      const chefNoteLine = selection.notesForChef.trim() ? `Notes for Chef: ${selection.notesForChef.trim()}` : 'Notes for Chef: No notes'

      if (!meal) {
        return `${mealName}\n${chefNoteLine}\nDavid rating: Not rated\nDavid comment: No comment yet\nLynn rating: Not rated\nLynn comment: No comment yet`
      }

      const davidRating = draftRatingValue(meal, 'David', week.weekOf, ratingForMealWeek(meal, 'David', week.weekOf))
      const lynnRating = draftRatingValue(meal, 'Lynn', week.weekOf, ratingForMealWeek(meal, 'Lynn', week.weekOf))

      return [
        mealName,
        chefNoteLine,
        `David rating: ${formatRatingForEmail(davidRating)}`,
        `David comment: ${commentsByAuthorForEmail(meal, 'David', week.weekOf, selectionKey)}`,
        `Lynn rating: ${formatRatingForEmail(lynnRating)}`,
        `Lynn comment: ${commentsByAuthorForEmail(meal, 'Lynn', week.weekOf, selectionKey)}`,
      ].join('\n')
    })

    return `Meal feedback - Week of ${formatWeek(week.weekOf)}\n\n${mealLines.join('\n\n')}`
  }

  function openChefFeedbackEmail(week: WeeklySelection) {
    const body = buildChefFeedbackEmail(week)
    const mailto = `mailto:info@uniwellness.life?cc=${encodeURIComponent('dsr13@cox.net')}&subject=${encodeURIComponent(
      `Meal Feedback - Week of ${formatWeek(week.weekOf)}`,
    )}&body=${encodeURIComponent(body)}`

    persist({
      ...storedData,
      sentFeedbackWeeks: Array.from(new Set([...storedData.sentFeedbackWeeks, week.weekOf])),
      feedbackSubmittedAt: {
        ...storedData.feedbackSubmittedAt,
        [week.weekOf]: toIsoDate(new Date()),
      },
    })
    window.location.href = mailto
  }

  function finishRatingWeek(weekOf: string) {
    persist({
      ...storedData,
      completedRatingWeeks: Array.from(new Set([...storedData.completedRatingWeeks, weekOf])),
    })
    setActiveRatingWeekOf('')
  }

  function renderMealCard(meal: Meal) {
    const selected = selectedMealIds.includes(meal.id)
    const disabled = selectionDisabled(meal)
    const latestComment = latestCommentForMeal(meal)
    const showRecommendation = optionMode !== 'all'
    const isEditing = editingMealIds.includes(meal.id)
    const orderedDates = orderedDatesForMeal(meal)
    const avgRating = averageRatingForMeal(meal)
    const ratingCount = ratingCountForMeal(meal)

    return (
      <article className={['meal-card', selected ? 'selected' : '', isMealNearExpiration(meal) ? 'expires-soon' : ''].filter(Boolean).join(' ')} key={meal.id}>
          <div className="meal-card-header">
            <div className="meal-title-static selectable-meal-title">
              <button
                type="button"
                className="meal-select-button"
                onClick={() => toggleMeal(meal)}
                disabled={disabled}
                aria-label={`${selected ? 'Remove' : 'Select'} ${meal.description}`}
              >
                <span className="checkbox" aria-hidden="true">{selected ? '✓' : ''}</span>
              </button>
              <strong>{meal.description}</strong>
            </div>
            <div className="status-choice-row" aria-label="Meal status">
              {(['notOrdered', 'ordered', 'favorite', 'doNotOrderAgain'] as MealStatus[]).map((status) => (
                <button
                  type="button"
                  className={meal.status === status ? `status-chip active-status ${status}` : 'status-chip'}
                  onClick={() => updateMealOverride(meal.id, { status })}
                  key={status}
                >
                  {statusLabels[status]}
                </button>
              ))}
            </div>
          </div>
        <div className="meal-card-body">
          {latestComment && (
            <div className="latest-comment">
              <strong>Latest comment:</strong> {latestComment.text}
              <span>{latestComment.author} · {formatLastOrdered(latestComment.date)}</span>
            </div>
          )}
          {showRecommendation && <span className="recommendation"><strong>Recommended because:</strong> {recommendationReason(meal)}</span>}
          {isEditing && (
            <div className="meal-edit-row">
              <label>
                Meal name
                <input value={meal.description} onChange={(event) => updateMealCard(meal, { description: event.target.value })} />
              </label>
              <label>
                Category
                <select value={meal.category} disabled={selected} onChange={(event) => updateMealCard(meal, { category: event.target.value as MealCategory })} title={selected ? 'Remove this meal from the selection before changing its category.' : undefined}>
                  {(['breakfast', 'lunchDinner', 'lowCalorie'] as MealCategory[]).map((category) => (
                    <option value={category} key={category}>{categoryLabels[category]}</option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <div className="meal-meta unified-meta">
            {renderRatingControl(meal, 'David', toIsoDate(new Date()), meal.davidRating)}
            {renderRatingControl(meal, 'Lynn', toIsoDate(new Date()), meal.lynnRating)}
            {avgRating !== null && <span>Average rating: {avgRating.toFixed(1)}/5 ({ratingCount})</span>}
            {meal.expiresAt && <span>Available through: {formatLastOrdered(meal.expiresAt)}</span>}
            <span>Last ordered: {formatLastOrdered(meal.lastOrderedDate)}</span>
            <span>Times ordered: {meal.timesOrdered}</span>
            {orderedDates.length > 1 && <span>Ordered dates: {orderedDates.map(formatLastOrdered).join(', ')}</span>}
          </div>
        </div>
        {selected && (
          <label className="chef-note-field">
            Notes for Chef
            <textarea
              value={chefNotes[meal.id] ?? ''}
              onChange={(event) => setChefNotes((current) => ({ ...current, [meal.id]: event.target.value }))}
              placeholder="Optional meal-specific note for the chef"
            />
          </label>
        )}
        <div className="meal-card-bottom-actions">
          <button
            type="button"
            className={isEditing ? 'icon-action-button active-icon-action' : 'icon-action-button'}
            onClick={() => setEditingMealIds((current) => current.includes(meal.id) ? current.filter((mealId) => mealId !== meal.id) : [...current, meal.id])}
            aria-label={`${isEditing ? 'Close editor for' : 'Edit'} ${meal.description}`}
          >
            ✎
          </button>
          <button type="button" className="icon-action-button delete-meal-button" onClick={() => deleteMeal(meal)} aria-label={`Delete ${meal.description}`}>
            🗑
          </button>
        </div>
      </article>
    )
  }

  function renderSortableTableHeader(label: string, key: TableSortKey) {
    const isActive = tableSort.key === key

    return (
      <th aria-sort={isActive ? (tableSort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className="table-sort-button" onClick={() => updateTableSort(key)}>
          {label}<span aria-hidden="true">{isActive ? (tableSort.direction === 'asc' ? ' ↑' : ' ↓') : ' ↕'}</span>
        </button>
      </th>
    )
  }

  function renderMealTableRow(meal: Meal) {
    const selected = selectedMealIds.includes(meal.id)
    const disabled = selectionDisabled(meal)
    const feedbackNotes = feedbackNotesForMeal(meal)
    const latestChefNote = latestChefNoteForMeal(meal)
    const lynnRating = latestRatingForMeal(meal, 'Lynn')
    const davidRating = latestRatingForMeal(meal, 'David')
    const isEditing = editingMealIds.includes(meal.id)

    return (
      <tr className={[selected ? 'selected-table-row' : '', isMealNearExpiration(meal) ? 'expires-soon-table-row' : ''].filter(Boolean).join(' ')} key={meal.id}>
        <td className="select-column">
          <input
            type="checkbox"
            checked={selected}
            disabled={disabled}
            onChange={() => toggleMeal(meal)}
            aria-label={`${selected ? 'Remove' : 'Select'} ${meal.description}`}
          />
        </td>
        <td className="meal-name-column">
          {isEditing ? (
            <input value={meal.description} onChange={(event) => updateMealCard(meal, { description: event.target.value })} aria-label="Meal name" />
          ) : (
            <strong>{meal.description}</strong>
          )}
          {optionMode !== 'all' && <small>{recommendationReason(meal)}</small>}
        </td>
        <td>
          <select value={meal.status} onChange={(event) => updateMealCard(meal, { status: event.target.value as MealStatus })} aria-label={`Status for ${meal.description}`}>
            {(['notOrdered', 'ordered', 'favorite', 'doNotOrderAgain'] as MealStatus[]).map((status) => (
              <option value={status} key={status}>{statusLabels[status]}</option>
            ))}
          </select>
        </td>
        <td>
          {isEditing ? (
            <select value={meal.category} disabled={selected} onChange={(event) => updateMealCard(meal, { category: event.target.value as MealCategory })} aria-label={`Category for ${meal.description}`} title={selected ? 'Remove this meal from the selection before changing its category.' : undefined}>
              {(['breakfast', 'lunchDinner', 'lowCalorie'] as MealCategory[]).map((category) => (
                <option value={category} key={category}>{categoryLabels[category]}</option>
              ))}
            </select>
          ) : categoryLabels[meal.category]}
        </td>
        <td>{meal.expiresAt ? formatLastOrdered(meal.expiresAt) : '—'}</td>
        <td>{formatLastOrdered(meal.lastOrderedDate)}</td>
        <td className="numeric-table-cell">{meal.timesOrdered}</td>
        <td className="feedback-column">
          {feedbackNotes.length > 0 ? (
            <div className="table-note-list">
              {feedbackNotes.map((note) => (
                <div key={`${note.author}-${note.text}`}>
                  <span>{note.text}</span>
                  <small>{note.author}{note.date ? ` · ${formatLastOrdered(note.date)}` : ''}</small>
                </div>
              ))}
            </div>
          ) : <span className="empty-table-value">No feedback</span>}
        </td>
        <td className="chef-notes-column">
          {selected ? (
            <textarea
              value={chefNotes[meal.id] ?? ''}
              onChange={(event) => setChefNotes((current) => ({ ...current, [meal.id]: event.target.value }))}
              placeholder="Optional note"
              aria-label={`Notes for Chef for ${meal.description}`}
            />
          ) : latestChefNote ? (
            <>
              <span>{latestChefNote}</span>
              <small>Most recent saved note</small>
            </>
          ) : <span className="empty-table-value">Select meal to add</span>}
          {selected && latestChefNote && !chefNotes[meal.id]?.trim() && <small>Previous note: {latestChefNote}</small>}
        </td>
        <td className="rating-table-cell">{lynnRating === null ? '—' : `${lynnRating}/5`}</td>
        <td className="rating-table-cell">{davidRating === null ? '—' : `${davidRating}/5`}</td>
        <td className="table-actions-column">
          <button
            type="button"
            className={isEditing ? 'icon-action-button active-icon-action' : 'icon-action-button'}
            onClick={() => setEditingMealIds((current) => current.includes(meal.id) ? current.filter((mealId) => mealId !== meal.id) : [...current, meal.id])}
            aria-label={`${isEditing ? 'Close editor for' : 'Edit'} ${meal.description}`}
          >
            ✎
          </button>
          <button type="button" className="icon-action-button delete-meal-button" onClick={() => deleteMeal(meal)} aria-label={`Delete ${meal.description}`}>
            🗑
          </button>
        </td>
      </tr>
    )
  }

  function renderHistorySelection(selection: WeeklySelection['selections'][number], weekOf: string, showFeedbackTools = false) {
    const selectionKey = historySelectionKey(selection)
    const editedDescription = storedData.unmatchedEdits[selectionKey] ?? selection.description
    const meal = selection.mealId ? mealById.get(selection.mealId) : mealByDescription.get(normalizeDescription(editedDescription))
    const draft = commentDrafts[selectionKey] ?? { author: 'Lynn', text: '' }
    const isEditing = meal ? editingMealIds.includes(meal.id) : false
    const orderedDates = meal ? orderedDatesForMeal(meal) : []
    const avgRating = meal ? averageRatingForMeal(meal) : null
    const ratingCount = meal ? ratingCountForMeal(meal) : 0
    const missingAuthors = meal ? missingRatingAuthors(meal, weekOf) : []
    const cardClassName = [
      'meal-card history-card',
      showFeedbackTools ? 'active-rating-card' : '',
      missingAuthors.length > 0 ? 'needs-rating-card' : '',
    ].filter(Boolean).join(' ')

    return (
      <article className={cardClassName} key={selectionKey}>
        <div className="meal-card-header">
          <div className="meal-title-static">
            <span className="checkbox checked-box" aria-hidden="true">✓</span>
            <div>
              <strong>{meal?.description ?? editedDescription}</strong>
            </div>
          </div>
          {meal && (
            <div className="status-choice-row" aria-label="Meal status">
              {(['notOrdered', 'ordered', 'favorite', 'doNotOrderAgain'] as MealStatus[]).map((status) => (
                <button
                  type="button"
                  className={meal.status === status ? `status-chip active-status ${status}` : 'status-chip'}
                  onClick={() => updateMealCard(meal, { status })}
                  key={status}
                >
                  {statusLabels[status]}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="meal-card-body">
          {selection.notesForChef && <p className="chef-note-display"><strong>Notes for Chef:</strong> {selection.notesForChef}</p>}
          {!meal && (
            <label className="unmatched-editor">
              Edit meal name to match a menu card
              <input value={editedDescription} onChange={(event) => updateUnmatchedDescription(selectionKey, event.target.value)} />
            </label>
          )}
          {meal ? (
            <>
              <div className="comment-list">
                {commentsForMeal(meal).map(renderCommentEntry)}
                {selection.comments && !meal.comments.includes(selection.comments) && (() => {
                  const commentId = `${meal.id}-${weekOf}-${slugify(selection.comments)}`
                  if (storedData.deletedCommentIds.includes(commentId)) return null
                  return renderCommentEntry({
                    id: commentId,
                    author: storedData.editedComments[commentId]?.author ?? 'Imported',
                    date: weekOf,
                    text: storedData.editedComments[commentId]?.text ?? selection.comments,
                  })
                })()}
              </div>
              <div className="meal-meta unified-meta">
                {isEditing && (
                  <div className="meal-edit-row">
                    <label>
                      Meal name
                      <input value={meal.description} onChange={(event) => updateMealCard(meal, { description: event.target.value })} />
                    </label>
                    <label>
                      Category
                      <select value={meal.category} onChange={(event) => updateMealCard(meal, { category: event.target.value as MealCategory })}>
                        {(['breakfast', 'lunchDinner', 'lowCalorie'] as MealCategory[]).map((category) => (
                          <option value={category} key={category}>{categoryLabels[category]}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
                {showFeedbackTools && renderRatingControl(meal, 'David', weekOf, ratingForMealWeek(meal, 'David', weekOf))}
                {showFeedbackTools && renderRatingControl(meal, 'Lynn', weekOf, ratingForMealWeek(meal, 'Lynn', weekOf))}
                {avgRating !== null && <span>Average rating: {avgRating.toFixed(1)}/5 ({ratingCount})</span>}
                {missingAuthors.length > 0 && <span className="needs-rating-pill">Needs rating: {missingAuthors.join(' and ')}</span>}
                <span>Last ordered: {formatLastOrdered(meal.lastOrderedDate)}</span>
                <span>Times ordered: {meal.timesOrdered}</span>
                {orderedDates.length > 1 && <span>Ordered dates: {orderedDates.map(formatLastOrdered).join(', ')}</span>}
              </div>
              {showFeedbackTools && (
                <div className="add-comment-row">
                  <select value={draft.author} onChange={(event) => setCommentDrafts((current) => ({ ...current, [selectionKey]: { ...draft, author: event.target.value } }))}>
                    <option value="Lynn">Lynn</option>
                    <option value="David">David</option>
                  </select>
                  <input
                    value={draft.text}
                    placeholder={`Add a comment for week of ${formatWeekHeading(weekOf)}`}
                    onChange={(event) => setCommentDrafts((current) => ({ ...current, [selectionKey]: { ...draft, text: event.target.value } }))}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      addMealComment(meal.id, draft.author, draft.text, weekOf)
                      setCommentDrafts((current) => ({ ...current, [selectionKey]: { ...draft, text: '' } }))
                    }}
                  >
                    Add comment
                  </button>
                </div>
              )}
            </>
          ) : (
            <p className="unmatched-note">This imported meal is not matched to a current menu card yet.</p>
          )}
        </div>
        {meal && (
          <div className="meal-card-bottom-actions">
            <button
              type="button"
              className={isEditing ? 'icon-action-button active-icon-action' : 'icon-action-button'}
              onClick={() => setEditingMealIds((current) => current.includes(meal.id) ? current.filter((mealId) => mealId !== meal.id) : [...current, meal.id])}
              aria-label={`${isEditing ? 'Close editor for' : 'Edit'} ${meal.description}`}
            >
              ✎
            </button>
            <button type="button" className="icon-action-button delete-meal-button" onClick={() => deleteMeal(meal)} aria-label={`Delete ${meal.description}`}>
              🗑
            </button>
          </div>
        )}
      </article>
    )
  }

  if (screen === 'history') {
    return (
      <main className="app-shell">
        <section className="hero-card wide-card selection-card">
          <div className="page-topline">
            <p className="eyebrow">Forkcast</p>
            <button type="button" className="secondary-button compact-button" onClick={() => setScreen('home')}>Home</button>
          </div>
          <h1>Current & previous selections</h1>
          <p className="subtitle">Review submitted weeks, rate meals, add comments, and update meal status.</p>
          <div className="history-view-toggle" role="group" aria-label="Selection history layout">
            <span>View</span>
            <button
              type="button"
              className={historyView === 'card' ? 'control-active' : 'control-button'}
              aria-pressed={historyView === 'card'}
              onClick={() => setHistoryView('card')}
            >
              Cards
            </button>
            <button
              type="button"
              className={historyView === 'list' ? 'control-active' : 'control-button'}
              aria-pressed={historyView === 'list'}
              onClick={() => setHistoryView('list')}
            >
              List
            </button>
          </div>
          <div className="history-list">
            {allSubmittedWeeks.map((week) => {
              const isSkipped = week.selections.length === 0
              const ratingsCompleted = storedData.completedRatingWeeks.includes(week.weekOf)
              const feedbackSent = storedData.sentFeedbackWeeks.includes(week.weekOf)
              const feedbackSubmittedAt = storedData.feedbackSubmittedAt[week.weekOf]
              const isRatingWeek = !isSkipped && !ratingsCompleted && activeRatingWeekOf === week.weekOf
              const missingRatings = week.selections.filter((selection) => {
                const meal = selection.mealId ? mealById.get(selection.mealId) : mealByDescription.get(normalizeDescription(selection.description))
                if (!meal) return false
                return ratingForMealWeek(meal, 'David', week.weekOf) === null || ratingForMealWeek(meal, 'Lynn', week.weekOf) === null
              }).length

              return (
              <section className={isRatingWeek ? 'history-week rating-week-active' : 'history-week'} key={`${week.weekOf}-${week.submittedAt}`}>
                <div className="section-heading">
                  <div>
                    <h2>Week of {formatWeekHeading(week.weekOf)}</h2>
                    <p>{isSkipped ? 'Skipped' : <>{week.weekOf === currentWeekOf ? 'Current week' : `Submitted ${formatWeek(week.submittedAt)}`}{feedbackSent ? ` · Ratings submitted${feedbackSubmittedAt ? ` ${formatWeek(feedbackSubmittedAt)}` : ''}` : ratingsCompleted ? ' · Ratings completed' : missingRatings > 0 ? ` · ${missingRatings} meals need ratings` : ' · All meals rated'}</>}</p>
                    {!isSkipped && (week.extraSmall !== undefined || week.extraLarge !== undefined) && (
                      <p>{week.extraSmall ?? 0} additional small · {week.extraLarge ?? 0} additional large</p>
                    )}
                  </div>
                  {!isSkipped && <div className="section-actions">
                    {!ratingsCompleted && (
                      <button
                        type="button"
                        className={isRatingWeek ? 'compact-button' : 'secondary-button compact-button'}
                        disabled={isRatingWeek && missingRatings > 0}
                        onClick={() => isRatingWeek ? finishRatingWeek(week.weekOf) : setActiveRatingWeekOf(week.weekOf)}
                      >
                        {isRatingWeek ? 'Done rating' : 'Rate meals for this week'}
                      </button>
                    )}
                    {ratingsCompleted && !feedbackSent && (
                      <button type="button" className="secondary-button compact-button" onClick={() => openChefFeedbackEmail(week)}>
                        Send email to chef
                      </button>
                    )}
                    {feedbackSent && (
                      <span className="ratings-submitted-status">
                        Ratings submitted{feedbackSubmittedAt ? ` ${formatWeek(feedbackSubmittedAt)}` : ''}
                      </span>
                    )}
                    <button type="button" className="secondary-button compact-button" onClick={() => startWeekSelection(week.weekOf)}>
                      Re-select week
                    </button>
                  </div>}
                </div>
                {isRatingWeek && <p className="rating-week-prompt">Rate David and Lynn, save every rating, then click Done rating.</p>}
                <div className={`history-meals history-meals-${historyView}`}>{week.selections.map((selection) => renderHistorySelection(selection, week.weekOf, isRatingWeek))}</div>
              </section>
              )
            })}
          </div>
          <div className="footer-actions">
            <button type="button" className="secondary-button" onClick={() => setScreen('home')}>Back</button>
          </div>
        </section>
      </main>
    )
  }

  if (screen === 'review') {
    return (
      <main className="app-shell">
        <section className="hero-card wide-card review-card">
          <div className="page-topline">
            <p className="eyebrow">Forkcast</p>
            <div className="top-actions">
              {optionMode === 'all' && <button type="button" className="secondary-button compact-button" onClick={() => setShowAddMeal((current) => !current)}>+ New</button>}
              <button type="button" className="secondary-button compact-button" onClick={() => setScreen('home')}>Home</button>
            </div>
          </div>
          <h1 className="review-title">Review week of {formatWeek(selectedWeekOf)}</h1>
          <p className="subtitle review-subtitle">Confirm quantities and chef notes before sending.</p>
          <div className="review-list">
            {selectedMeals.map((meal) => {
              const qty = getQuantity(meal)
              return (
                <div className="review-row" key={meal.id}>
                  <div className="review-meal-text">
                    <strong>{meal.description}</strong>
                    <span>{categoryLabels[meal.category]}</span>
                    <label className="chef-note-field inline-note">
                      Notes for Chef
                      <textarea
                        value={chefNotes[meal.id] ?? ''}
                        onChange={(event) => setChefNotes((current) => ({ ...current, [meal.id]: event.target.value }))}
                      />
                    </label>
                  </div>
                  <div className="quantity-grid">
                    <label>David<input type="number" min="0" value={qty.david} onChange={(event) => updateQuantity(meal, 'david', Number(event.target.value))} /></label>
                    <label>Lynn<input type="number" min="0" value={qty.lynn} onChange={(event) => updateQuantity(meal, 'lynn', Number(event.target.value))} /></label>
                  </div>
                </div>
              )
            })}
          </div>
          <section className="extra-meals">
            <div><h2>Extra Meals</h2><p>Optional additional meals.</p></div>
            <div className="review-settings">
              <label>Small<input type="number" value={extraSmall} min="0" onChange={(event) => setExtraSmall(Math.max(0, Number(event.target.value)))} /></label>
              <label>Large<input type="number" value={extraLarge} min="0" onChange={(event) => setExtraLarge(Math.max(0, Number(event.target.value)))} /></label>
            </div>
          </section>
          <div className="footer-actions">
            <button type="button" className="secondary-button" onClick={() => setScreen('pick')}>Back to picks</button>
            <button type="button" onClick={approveAndSave}>Approve & save</button>
          </div>
          <section className="email-preview">
            <h2>Chef Email</h2>
            <p>Edit this before sending if you want to add comments.</p>
            {approved && <p className="approved-message">Approved and saved. Email copied to clipboard.</p>}
            <textarea value={chefEmail} onChange={(event) => { setGeneratedEmail(event.target.value); setApproved(false); setChefEmailOpened(false) }} />
            <button type="button" onClick={openChefEmail}>Open email to chef</button>
            <button type="button" onClick={finishWeekSelection} disabled={!chefEmailOpened}>Done</button>
          </section>
        </section>
      </main>
    )
  }

  if (screen === 'pick') {
    const menuCategories: MealCategory[] = ['breakfast', 'lunchDinner', 'lowCalorie']
    const tableMeals = sortedTableMeals(menuCategories.flatMap((category) => visibleMealsForCategory(category)))
    const mainSelectedCount = selectedMeals.filter((meal) => meal.category !== 'breakfast').length

    return (
      <main className="app-shell">
        <section className={menuView === 'table' ? 'hero-card wide-card table-layout-card' : 'hero-card wide-card'}>
          <div className="page-topline">
            <p className="eyebrow">Forkcast</p>
            <button type="button" className="secondary-button compact-button" onClick={() => setScreen('home')}>Home</button>
          </div>
          <h1>Selecting meals for {formatWeek(selectedWeekOf)}</h1>
          <p className="subtitle">Choose one breakfast and four main meals in any mix of lunch / dinner and low calorie options.</p>
          <div className="skip-week-action">
            <button type="button" className="secondary-button" onClick={skipWeekAndNotifyChef}>Skip week and notify chef</button>
          </div>
          <div className="option-controls" aria-label="Meal option display controls">
            <button type="button" className={optionMode === 'recommended' ? 'control-active' : 'control-button'} onClick={() => { setOptionMode('recommended'); setShowAddMeal(false) }}>Recommended</button>
            <button type="button" className={optionMode === 'more' ? 'control-active' : 'control-button'} onClick={() => { setOptionMode('more'); setShowAddMeal(false) }}>More options</button>
            <button type="button" className={optionMode === 'all' ? 'control-active' : 'control-button'} onClick={() => { setOptionMode('all'); setShowAddMeal(false) }}>All options</button>
          </div>
          <div className="view-toggle" aria-label="Menu layout">
            <span>View</span>
            <button type="button" className={menuView === 'table' ? 'control-active' : 'control-button'} onClick={() => setMenuView('table')} aria-pressed={menuView === 'table'}>List</button>
            <button type="button" className={menuView === 'block' ? 'control-active' : 'control-button'} onClick={() => setMenuView('block')} aria-pressed={menuView === 'block'}>Card</button>
          </div>
          {optionMode === 'all' && showAddMeal && (
            <section className="add-meal-panel" aria-label="Add meal card">
              <div className="add-meal-form">
                <label>
                  Category
                  <select value={newMealDraft.category} onChange={(event) => setNewMealDraft((current) => ({ ...current, category: event.target.value as MealCategory }))}>
                    {(['breakfast', 'lunchDinner', 'lowCalorie'] as MealCategory[]).map((category) => (
                      <option value={category} key={category}>{categoryLabels[category]}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Meal name
                  <input value={newMealDraft.description} onChange={(event) => setNewMealDraft((current) => ({ ...current, description: event.target.value }))} placeholder="Enter meal description" />
                </label>
                <button type="button" onClick={addCustomMeal} disabled={!newMealDraft.description.trim()}>Add meal</button>
              </div>
              <div className="import-meals-panel">
                <label>
                  Paste meal names
                  <textarea
                    value={importMealDraft.text}
                    onChange={(event) => setImportMealDraft((current) => ({ ...current, text: event.target.value }))}
                    placeholder="Breakfast\nEgg bites\nLunch/Dinner\nPad thai\nLow Calorie\nGarlic lemon chicken"
                  />
                </label>
                <div className="import-actions">
                  <button type="button" onClick={importPastedMeals} disabled={!importMealDraft.text.trim()}>Import pasted list</button>
                  <label className="file-import-button">
                    Upload spreadsheet
                    <input type="file" accept=".xlsx,.xls,.csv" onChange={importSpreadsheet} />
                  </label>
                </div>
                {importMessage && <p className="import-message">{importMessage}</p>}
              </div>
            </section>
          )}
          {(optionMode === 'all' || menuView === 'table') && (
            <div className="meal-search">
              <label htmlFor="meal-search-field">{menuView === 'table' ? 'Search all list columns' : 'Search meals'}</label>
              <span className="meal-search-input">
                <input
                  id="meal-search-field"
                  value={mealSearch}
                  onChange={(event) => setMealSearch(event.target.value)}
                  placeholder={menuView === 'table' ? 'Search meals, status, category, notes, or ratings' : 'Start typing a meal name'}
                  autoComplete="off"
                />
                {mealSearch && <button type="button" className="meal-search-clear" onClick={() => setMealSearch('')} aria-label="Clear search">X</button>}
              </span>
            </div>
          )}
          {optionMode === 'all' && (
            <>
              <div className="meal-filter-heading">
                <strong>Filters</strong>
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={clearMealFilters}
                  disabled={!mealSearch && starFilter === 0 && statusFilter === 'all' && !favoritesOnly && categoryFilter === 'all'}
                >
                  Clear all filters
                </button>
              </div>
              <div className="meal-filter-controls" aria-label="Meal filters">
                <label>
                  Stars
                  <select value={starFilter} onChange={(event) => setStarFilter(Number(event.target.value))}>
                    <option value={0}>Any stars</option>
                    {[5, 4, 3, 2, 1].map((rating) => (
                      <option value={rating} key={rating}>{rating}+ stars</option>
                    ))}
                  </select>
                </label>
                <label>
                  Status
                  <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as MealStatus | 'all')}>
                    <option value="all">Any status</option>
                    {(['notOrdered', 'ordered', 'favorite', 'doNotOrderAgain'] as MealStatus[]).map((status) => (
                      <option value={status} key={status}>{statusLabels[status]}</option>
                    ))}
                  </select>
                </label>
                <label className="favorite-filter">
                  <input type="checkbox" checked={favoritesOnly} onChange={(event) => setFavoritesOnly(event.target.checked)} />
                  Favorites only
                </label>
              </div>
            </>
          )}
          <nav className="selection-progress-bar" aria-label="Selection progress and category filters">
            <button
              type="button"
              className={`${selectedBreakfastCount === 1 ? 'complete-pill' : 'open-pill'}${categoryFilter === 'breakfast' ? ' active-category-filter' : ''}`}
              onClick={() => toggleCategoryFilter('breakfast')}
              aria-pressed={categoryFilter === 'breakfast'}
            >
              Breakfast: {selectedBreakfastCount}/1
            </button>
            <button
              type="button"
              className={`open-pill${categoryFilter === 'lunchDinner' ? ' active-category-filter' : ''}`}
              onClick={() => toggleCategoryFilter('lunchDinner')}
              aria-pressed={categoryFilter === 'lunchDinner'}
            >
              Lunch / Dinner: {selectedCount(meals, selectedMealIds, 'lunchDinner')}
            </button>
            <button
              type="button"
              className={`open-pill${categoryFilter === 'lowCalorie' ? ' active-category-filter' : ''}`}
              onClick={() => toggleCategoryFilter('lowCalorie')}
              aria-pressed={categoryFilter === 'lowCalorie'}
            >
              Low Calorie: {selectedCount(meals, selectedMealIds, 'lowCalorie')}
            </button>
            <button
              type="button"
              className={`${mainSelectedCount === 4 ? 'complete-pill' : 'open-pill'}${categoryFilter === 'main' ? ' active-category-filter' : ''}`}
              onClick={() => toggleCategoryFilter('main')}
              aria-pressed={categoryFilter === 'main'}
            >
              Main meals: {mainSelectedCount}/4
            </button>
            {menuView === 'table' && <span className="table-result-count">{tableMeals.length} meals shown</span>}
          </nav>
          {menuView === 'block' ? menuCategories.filter(categoryMatchesFilter).map((category) => {
              const count = selectedCount(meals, selectedMealIds, category)
              const target = categoryTargets[category]
              const visibleMeals = visibleMealsForCategory(category)
              const categoryComplete = category === 'breakfast' ? count === 1 : mainSelectedCount === 4
              const slotsLeft = category === 'breakfast' ? 1 - count : 4 - mainSelectedCount
              return (
                <section className="meal-section" id={`${category}-section`} key={category}>
                  <div className="section-heading">
                    <div>
                      <h2>{categoryLabels[category]}</h2>
                      <p>{category === 'breakfast' ? `Choose 1. Selected ${count} of 1.` : `Recommended ${target}. Selected ${count} here and ${mainSelectedCount} of 4 main meals total.`} Showing {visibleMeals.length} of {meals.filter((meal) => meal.category === category && !isMealArchivedForSelection(meal)).length} menu options.</p>
                    </div>
                    <span className={categoryComplete ? 'complete-pill' : 'open-pill'}>{categoryComplete ? 'Complete' : `${slotsLeft} ${category === 'breakfast' ? 'breakfast' : 'main'} left`}</span>
                  </div>
                  <div className="meal-list">{visibleMeals.map(renderMealCard)}</div>
                </section>
              )
            }) : (
              <section className="menu-table-section" aria-label="Meal options list">
                <p className="table-scroll-hint">Click a column heading to sort. Swipe horizontally on smaller screens.</p>
                <div className="menu-table-shell">
                  <table className="menu-table">
                    <thead>
                      <tr>
                        <th className="select-column">Select</th>
                        {renderSortableTableHeader('Meal', 'description')}
                        {renderSortableTableHeader('Ordered Status', 'status')}
                        {renderSortableTableHeader('Category', 'category')}
                        {renderSortableTableHeader('Expires', 'expiresAt')}
                        {renderSortableTableHeader('Last Ordered', 'lastOrderedDate')}
                        {renderSortableTableHeader('Times Ordered', 'timesOrdered')}
                        {renderSortableTableHeader('Feedback Notes', 'feedback')}
                        {renderSortableTableHeader('Notes for Chef', 'chefNotes')}
                        {renderSortableTableHeader('Last Lynn Rating', 'lynnRating')}
                        {renderSortableTableHeader('Last David Rating', 'davidRating')}
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tableMeals.length > 0
                        ? tableMeals.map(renderMealTableRow)
                        : <tr><td className="empty-table-row" colSpan={12}>No meals match the current search and filters.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          <div className="footer-actions">
            <button type="button" className="secondary-button" onClick={() => setScreen('home')}>Back</button>
            <button type="button" disabled={!selectionIsComplete} onClick={() => setScreen('review')}>Review {selectedMealIds.length}/5 selected</button>
          </div>
          {selectionTrayOpen ? (
            <aside className="selection-tray" aria-label="Selected meals" aria-live="polite">
              <div className="selection-tray-header">
                <div>
                  <strong>Selected meals</strong>
                  <span>{selectedMealIds.length}/5 selected</span>
                </div>
                <button type="button" className="secondary-button compact-button" onClick={() => setSelectionTrayOpen(false)}>Hide</button>
              </div>
              <div className="selection-tray-list">
                {selectedMeals.length > 0 ? selectedMeals.map((meal) => (
                  <div className="selection-tray-item" key={meal.id}>
                    <div>
                      <strong>{meal.description}</strong>
                      <span>{categoryLabels[meal.category]}</span>
                    </div>
                    <button type="button" className="selection-tray-remove" onClick={() => toggleMeal(meal)} aria-label={`Remove ${meal.description}`}>Remove</button>
                  </div>
                )) : <p>No meals selected yet.</p>}
              </div>
              {selectedMealIds.length === 5 && !selectionIsComplete && <p className="selection-tray-warning">Choose exactly one breakfast and four main meals.</p>}
              <button type="button" disabled={!selectionIsComplete} onClick={() => setScreen('review')}>Review selections</button>
            </aside>
          ) : (
            <button type="button" className="selection-tray-reopen" onClick={() => setSelectionTrayOpen(true)}>Selected {selectedMealIds.length}/5</button>
          )}
        </section>
      </main>
    )
  }

  const upcomingWeeks = upcomingUnsubmittedWeeks()

  return (
    <main className="app-shell">
      <section className="hero-card">
        <p className="eyebrow">Meals you can eat.</p>
        <img className="home-logo" src={`${import.meta.env.BASE_URL}forkcast-logo.svg`} alt="Forkcast" />
        <h1 className="sr-only">Forkcast</h1>
        <p className="subtitle">Order. Eat. Rate. Repeat.</p>

        {today.getDay() === 6 && currentWeekSelection && currentWeekSelection.selections.length > 0 && (
          <div className="reminder-card">
            <strong>Saturday review</strong>
            <span>Review week of {formatWeek(currentWeekSelection.weekOf)} before selecting upcoming meals.</span>
            <button type="button" className="secondary-button" onClick={() => setScreen('history')}>Review meals</button>
          </div>
        )}

        {showSaturdaySelectPrompt && saturdayTargetWeek && (
          <div className="reminder-card highlight-card">
            <strong>Selection reminder</strong>
            <span>Select meals for week of {formatWeek(saturdayTargetWeek)}.</span>
            <button type="button" onClick={() => startWeekSelection(saturdayTargetWeek)}>Select meals</button>
          </div>
        )}

        <div className="status-grid week-grid">
          {upcomingWeeks.map((week) => (
            <button type="button" className="week-button" onClick={() => startWeekSelection(week)} key={week}>
              <strong>Week of</strong>
              <span>{formatWeek(week)}</span>
              <small>{storedData.selectionDrafts[week]?.selectedMealIds.length ? 'Draft saved' : 'Select meals'}</small>
            </button>
          ))}
        </div>

        <div className="footer-actions single-action">
          <button type="button" className="secondary-button" onClick={() => openAllOptions()}>View all meal options</button>
          <button type="button" className="secondary-button" onClick={() => setScreen('history')}>View current and previous selections</button>
          <button type="button" className="secondary-button" onClick={() => openAllOptions(true)}>Add new menu options</button>
        </div>
      </section>
    </main>
  )
}

export default App
