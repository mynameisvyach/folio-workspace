// UI-only translations: native Anki names and IDs stay compatible with imports.
const noteTypes={
 'Basic':'Вопрос → ответ','Basic (and reversed card)':'Прямая и обратная карточка',
 'Basic (optional reversed card)':'Карточка с необязательным обратным направлением',
 'Basic (type in the answer)':'Карточка с вводом ответа','Cloze':'Пропуски в тексте',
 'Image Occlusion':'Скрытие частей изображения',
 'Folio basic':'Вопрос → ответ','Folio reverse':'Прямая и обратная карточка',
 'Folio cloze':'Пропуски в тексте','Folio choice':'Выбор ответа'
};
export const noteTypeLabel=name=>noteTypes[name]||name;
const orders={'Oldest seen first':'Сначала давно не повторявшиеся','Random':'Случайно','Increasing intervals':'По возрастанию интервала','Decreasing intervals':'По убыванию интервала','Most lapses':'Сначала чаще забываемые','Order added':'По порядку добавления','Order due':'По сроку повторения','Latest added first':'Сначала недавно добавленные','Ascending retrievability':'По возрастанию вероятности вспоминания','Descending retrievability':'По убыванию вероятности вспоминания','Relative overdueness':'По относительной просрочке'};
export const filterOrderLabel=name=>orders[name]||name;
