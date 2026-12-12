# Urtzi에 기여하기

Urtzi는 누구나 공짜로 쓰고, 고치고, 이어서 개발할 수 있는 프로젝트입니다(Apache License 2.0). 고친 것을 보내 주시는 것도 환영합니다. 다만 먼저 알아 두실 것이 있습니다.

> **In English.** Contributions are welcome under the Apache License 2.0, with a **Developer Certificate of Origin** sign-off on every commit (`git commit -s`). Nothing is promised: the author may read your change late, ask for changes, or not take it. Code written with AI tools is welcome if you say so and have checked it yourself. Run `npm test`; if layout changes on purpose, say which and why. Modified versions you publish yourself need another name than "Urtzi".

## 약속하지 않는 것

- 원작자 한 사람이 쓰면서 천천히 만드는 프로젝트이고, **지원(AS)이나 응답을 약속하지 않습니다.** 보내 주신 수정을 늦게 보거나, 고쳐 달라고 하거나, 받지 않을 수 있습니다.
- 돈을 받지도 주지도 않습니다. 기여에 대한 대가나 계약도 없습니다.
- 기다리기 어렵다면 포크해서 이어 가셔도 됩니다. 라이선스가 그것을 허락합니다. 다만 **"Urtzi"라는 이름과 마스코트(원작자의 고양이)는 라이선스에 들어 있지 않으니**, 고친 판을 따로 내놓을 때는 다른 이름을 써 주세요(`NOTICE`).

## 서명: DCO (Developer Certificate of Origin)

커밋마다 끝에 이 한 줄을 붙여 주세요. `git commit -s`로 커밋하면 git이 자동으로 붙입니다.

```
Signed-off-by: 이름 <이메일>
```

이 줄은 [Developer Certificate of Origin 1.1](https://developercertificate.org/)에 동의한다는 뜻입니다. 요약하면 이렇습니다.

1. 이 기여는 내가 직접 만들었고, 프로젝트의 라이선스로 내놓을 권리가 있다. 또는
2. 다른 사람의 작업을 바탕으로 했지만, 그 작업이 맞는 오픈 소스 라이선스이고 고쳐서 이 라이선스로 내놓을 권리가 있다. 또는
3. 이 기여는 1이나 2를 확인한 다른 사람에게서 받은 것이고, 나는 고치지 않았다.
4. 이 기여와 서명(이름, 이메일)이 공개 기록으로 남고 계속 배포된다는 것을 안다.

서명이 없는 커밋은 받지 않습니다. 회사에서 만든 코드라면, 회사가 내놓아도 된다고 했는지 먼저 확인해 주세요.

0.9.4 이후, 0.9.5 전까지의 커밋에는 서명이 없습니다. 원작자의 작업이라 기록은 그대로 두었고, 0.9.5부터는 모든 커밋에 서명합니다. AI 도구가 만든 커밋은 원작자가 읽고 합치며 서명합니다.

보낸 기여는 Apache License 2.0 5조에 따라 같은 라이선스로 내놓은 것으로 봅니다. 따로 계약서(CLA)는 받지 않습니다.

## AI 도구로 쓴 코드

Urtzi 자체가 Claude와 함께 만들어졌습니다(README의 "만든 사람과 만든 방식"). 그래서 AI 도구로 쓴 코드도 받습니다. 대신:

- 커밋 메시지나 설명에 **AI 도구를 썼다고 밝혀 주세요**(예: `Co-Authored-By:` 줄).
- **보낸 사람이 직접 읽고, 돌려 보고, 책임집니다.** DCO 서명은 AI가 쓴 부분에도 그대로 적용됩니다. 출처를 알 수 없는 코드를 AI가 그대로 옮겨 온 것 같으면 보내지 말아 주세요.

## 보내기 전에

- `npm test`로 Node 시험을 모두 돌려 주세요. Windows 앱(C#)을 고쳤다면 `Test-Urtzi.cmd`의 자가 테스트도 돌려 결과를 함께 알려 주세요.
- **결정성을 지켜 주세요.** 같은 입력·폭·측정기면 같은 결과가 나와야 합니다. 시각, 난수, 실행 속도에 따라 결과가 달라지는 코드는 받지 않습니다.
- 엔진의 배치 결과가 바뀌면 고정 해시 시험(`tests/cli.cjs`, `tests/chakra-host.cjs`, `tests/geometry.js`, `tests/equilibrium.js`)이 실패합니다. 일부러 바꾼 것이라면 **무엇이 왜 바뀌었는지** 적고 해시를 함께 고쳐 주세요. 배치 스냅샷(`docs/SNAPSHOT.md`)으로 바뀐 줄을 보여 주시면 가장 좋습니다.
- 출력 형식(`docs/SCHEMA.md`)의 고정 필드를 빼거나 뜻을 바꾸지 마세요. 꼭 필요하면 먼저 이야기해 주세요.
- **한계를 숨기지 않습니다.** 새 기능의 안 되는 점은 README의 "한계와 부족한 점"에 함께 적어 주세요.
- 사람이 결정하는 구조를 지켜 주세요. AI가 사람의 확인 없이 메모를 확정하거나, 차단한 문서를 보내거나, 파일을 바꾸게 하는 변경은 받지 않습니다.
- 페이지의 스크립트를 실행하거나, 인터넷에 몰래 나가거나, 열린 포트를 만드는 변경도 받지 않습니다.

## 손대기 좋은 일

README의 한계 목록에서 하나씩 집어 갈 수 있는 것들입니다.

- 배치: 세로·역방향 flex, grid 기본형, `position` 기본형(원본과 똑같이가 아니라 읽을 만하게)
- 웹: 크롬에서 보낸 페이지의 상대 링크를 원래 주소로, 문서 안 위치(`#…`)로 이동한 뒤 Alt+←로 돌아오기
- 형식: CSV를 표로 읽기, HWPX의 그림
- 명령줄: 번역 문구 넘침 검사(버튼·칸 폭에 문구가 들어가는지)
- 문서: 구조 안내 문서(영어), 영어로 된 CLI 설명
