import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { studySearch } from '../routeSearch'
import { lazyView } from '../lazyView'

const LegacyLessonStandalone = lazyView(() => import('../LegacyLessonView').then(m => m.LegacyLessonStandalone))

// paper-<subject>-<year>-<number> 是理化年卷题位（SciencePaper），lesson-<原ID> 是显式旧解析单题入口。
export const Route = createFileRoute('/item/$id')({
  validateSearch: studySearch,
  component: () => {
    const { id } = Route.useParams()
    const search = Route.useSearch()
    if (id.startsWith('lesson-') && /^lesson-[a-z0-9-]+$/.test(id)) {
      return <LegacyLessonStandalone key={id} lessonId={id.slice('lesson-'.length)}/>
    }
    const paper = id.match(/^paper-(physics|chemistry)-(\d{4})-(\d+)$/)
    if (paper) return <StudyPage subject={paper[1] as 'physics' | 'chemistry'}
      paper={{ year: paper[2], q: paper[3], fromCockpit: search.fromCockpit?.point ? search.fromCockpit : undefined,
        part: search.part, archiveFrom: search.archiveFrom, msub: search.msub, mtopic: search.mtopic,
        fromKnowledge: search.fromKnowledge }}/>
    return <StudyPage search={id.startsWith('lab-')
      ? { ...search, view: 'bank', lab: id, q: undefined }
      : { ...search, q: id }}/>
  },
})
