# mcp-server-hiworks

Claude 같은 AI 도구에서 하이웍스(Hiworks) 메일을 찾고, 읽고, 보낼 수 있게 해 주는 MCP 서버입니다.

✅ **2026-12-29 실제 하이웍스 메일함에서 작동 확인** (버전 0.4.1, Windows)<br>
검색어로 메일 찾기, 본문 검색, 여러 통 읽기, HTML 발송을 지원합니다. 비밀번호는 AI에게 전달되지 않습니다.

> 개인이 만든 비공식 프로젝트이며, 하이웍스 운영사와 관련이 없습니다.
>
> *Unofficial MCP server for Hiworks mail (Korean groupware): list, search and read mail over POP3S, with opt-in two-step sending over SMTPS. No dependencies. Verified against the live Hiworks service on 2026-12-29 (v0.4.1).*

- **기본은 읽기 전용입니다.** 발송은 직접 켜야 하고, 켜도 미리보기를 거쳐야 보낼 수 있습니다.
- **메일을 삭제하는 기능이 없습니다.**
- **하이웍스 메일 서버에만 접속합니다.** 외부 패키지를 쓰지 않습니다.
- **비밀번호는 운영체제의 보관 기능에 저장합니다.** AI에게 전달되지 않습니다.

[설치](#설치) · [사용 예](#사용-예) · [도구](#도구) · [메일 발송](#메일-발송) · [보안](#보안) · [문제 해결](#문제-해결) · [한계](#한계)

## 설치

### 준비

1. [Node.js](https://nodejs.org) 20.11 이상을 설치합니다.
2. 하이웍스 웹메일의 **메일 환경설정 > POP3/SMTP**에서 **사용 함**을 선택합니다. 메뉴가 없거나 바꿀 수 없으면 회사의 하이웍스 관리자에게 문의하세요.
3. 하이웍스에 OTP로 로그인한다면 같은 화면에서 **메일 전용 비밀번호**를 만들어 둡니다.

### 1. 계정 등록

터미널에서 실행합니다. 프로그램은 자동으로 내려받습니다.

```
npx -y mcp-server-hiworks setup
```

메일 주소와 비밀번호를 물어보고, 저장한 뒤 연결까지 확인합니다. OTP를 쓴다면 하이웍스 비밀번호 대신 메일 전용 비밀번호를 입력하세요.

| 운영체제 | 비밀번호 보관 위치 |
|---|---|
| Windows | `%USERPROFILE%\.hiworks-mail\credential.json`. DPAPI로 암호화하며 같은 Windows 사용자만 풀 수 있습니다 |
| macOS | 키체인 |
| Linux | Secret Service(GNOME 키링 등). `secret-tool`이 필요합니다: Debian/Ubuntu는 `libsecret-tools`, Fedora/Arch는 `libsecret` |

macOS와 Linux의 계정 등록은 흉내 낸 환경에서만 검사했고, 실제 기기에서는 아직 확인하지 못했습니다.

등록 대신 환경 변수 `HIWORKS_USERNAME`과 `HIWORKS_PASSWORD`를 쓸 수도 있습니다. 설정 파일에 적으면 비밀번호가 그대로 남으니 되도록 `setup`을 쓰세요.

### 2. AI 도구에 연결

**Claude Code**

Windows (PowerShell 또는 명령 프롬프트):

```
claude mcp add hiworks-mail --scope user -- cmd /c npx -y mcp-server-hiworks
```

macOS, Linux:

```
claude mcp add hiworks-mail --scope user -- npx -y mcp-server-hiworks
```

**Claude Desktop 등 JSON 설정을 쓰는 도구**

Claude Desktop은 **설정 > 개발자**(Settings > Developer > Edit Config)에서 `claude_desktop_config.json`을 열어 넣습니다. 이미 `mcpServers`가 있으면 그 안에 `hiworks-mail` 항목만 추가하세요.

Windows:

```json
{
  "mcpServers": {
    "hiworks-mail": {
      "command": "cmd",
      "args": ["/c", "npx", "-y", "mcp-server-hiworks"]
    }
  }
}
```

macOS, Linux:

```json
{
  "mcpServers": {
    "hiworks-mail": {
      "command": "npx",
      "args": ["-y", "mcp-server-hiworks"]
    }
  }
}
```

연결한 뒤에는 AI 도구를 완전히 껐다 켜거나 새 세션을 시작하세요.

### AI에게 설치 맡기기

Claude Code처럼 내 PC에서 명령을 실행할 수 있는 AI에게는 이렇게 요청해도 됩니다. 비밀번호는 채팅창에 적지 말고 터미널에 직접 입력하세요.

> https://github.com/cmswow/mcp-server-hiworks 를 README대로 설치하고 연결해 줘. 비밀번호는 내가 터미널에 직접 입력할게.

### 소스에서 실행하기

npm을 쓰지 않으려면 저장소를 내려받아 바로 실행할 수 있습니다. 계정 등록은 `node server.mjs setup`이고, 연결할 때는 `cmd /c npx -y mcp-server-hiworks`나 `npx -y mcp-server-hiworks` 자리에 `node "내려받은 폴더의 전체 경로/server.mjs"`를 씁니다.

```
git clone https://github.com/cmswow/mcp-server-hiworks.git
```

## 사용 예

평소 말하듯 요청하면 됩니다.

- "오늘 온 메일 정리해 줘"
- "지난주에 온 견적서 메일 찾아서 요약해 줘"
- "본문에 '납기 변경'이 들어간 메일을 최근 한 달에서 찾아 줘"
- "이 메일에 답장을 써 줘. 보내기 전에 보여 줘" (발송을 켰을 때)
- "이 내용을 표로 정리해서 메일로 보내 줘" (발송을 켰을 때)

## 도구

| 도구 | 하는 일 | 주요 입력 |
|---|---|---|
| `list_mails` | 최근 받은 메일 목록을 최신순으로 조회 | `hours`(기본 24, 최대 2160) 또는 `since`(예: `2026-12-29`), `limit`(기본 50, 최대 200) |
| `search_mails` | 제목, 보낸 사람, 받는 사람, 참조에서 검색. 단어를 띄어 쓰면 모두 포함한 메일만 찾음 | `query`, `in_body`(본문과 첨부 파일 이름도 검색), `days`(기본 30, 최대 365), `limit`(기본 20, 최대 100) |
| `read_mails` | 본문과 첨부 파일 이름 읽기 | `uids`(한 번에 최대 20통), `max_chars`(기본 4000, 최대 30000) |
| `prepare_mail` | 보낼 메일의 미리보기 작성. **발송하지 않음** | `to`, `cc`, `bcc`, `subject`, `body` 또는 `html`, `attachments`, `reply_to_uid` |
| `send_mail` | 미리보기로 확정한 메일 발송 | `draft_id` |

`prepare_mail`과 `send_mail`은 발송을 켰을 때만 나타납니다.

목록과 검색 결과의 `complete`가 `false`이면 확인하지 못한 메일이 있다는 뜻이고, 이유가 `incomplete_reason`에 함께 나옵니다.

## 메일 발송

켜기 전에 [보안](#보안)을 먼저 읽어 주세요.

### 켜는 방법

Claude Code에서는 기존 연결을 지우고 다시 추가합니다. macOS와 Linux에서는 `cmd /c`를 빼세요.

```
claude mcp remove hiworks-mail --scope user
claude mcp add hiworks-mail --scope user --env HIWORKS_ENABLE_SEND=1 --env HIWORKS_SEND_ALLOW=mycompany.com -- cmd /c npx -y mcp-server-hiworks
```

JSON 설정을 쓰는 도구에서는 `args` 아래에 `env`를 추가합니다. 앞줄 끝에 쉼표를 넣는 것을 잊지 마세요.

```json
"env": {
  "HIWORKS_ENABLE_SEND": "1",
  "HIWORKS_SEND_ALLOW": "mycompany.com"
}
```

### 설정

| 환경 변수 | 설명 | 비워 두면 |
|---|---|---|
| `HIWORKS_ENABLE_SEND` | `1`이면 발송 도구를 켭니다 | 읽기 전용 |
| `HIWORKS_SEND_ALLOW` | 받을 수 있는 도메인이나 주소. 쉼표로 구분 (예: `mycompany.com,kim@partner.co.kr`) | 누구에게나 발송 가능 |
| `HIWORKS_ATTACH_DIR` | 첨부를 허용할 폴더의 전체 경로. 여러 개면 Windows는 `;`, macOS와 Linux는 `:`로 구분 | 첨부 불가 |
| `HIWORKS_FROM_NAME` | 받는 사람에게 보일 내 이름 | 메일 주소만 표시 |
| `HIWORKS_BCC_SELF` | `1`이면 보낼 때마다 나를 숨은 참조에 넣습니다 | 사본 없음 |

이 서버로 보낸 메일은 웹메일의 **보낸 메일함에 남지 않습니다**(2026년 12월 확인). 기록이 필요하면 `HIWORKS_BCC_SELF`를 켜세요.

### 보내는 순서

1. AI가 `prepare_mail`로 미리보기를 만듭니다. 아직 아무것도 나가지 않습니다.
2. 받는 사람, 제목, 본문, 첨부를 확인합니다.
3. 승인하면 `send_mail`이 미리보기 그대로 한 번만 보냅니다. 미리보기는 30분 뒤 만료됩니다.

받는 사람이 한 명이라도 메일 서버에서 거절되면 아무에게도 보내지 않습니다.

### HTML 메일

표나 굵은 글씨가 필요하면 HTML로 보낼 수 있습니다. HTML을 못 보는 메일 프로그램을 위한 텍스트 본문은 자동으로 함께 들어갑니다. 웹메일이 문단 사이의 기본 간격을 없앨 수 있으니, 간격이 중요하면 "문단 간격을 넣어 줘"라고 요청하세요.

## 보안

**받은 메일에는 AI를 속이는 지시문이 숨어 있을 수 있습니다.** 읽기와 발송을 함께 켜면 그런 메일 때문에 정보가 밖으로 나갈 수 있습니다. 서버가 조회 결과에 주의 문구를 붙이지만, 그것만으로 완전히 막을 수는 없습니다.

발송을 켠다면 다음을 지켜 주세요.

- **`send_mail`을 자동 허용하지 말고 매번 승인하세요.** 사용자가 미리보기를 정말 확인했는지는 서버가 알 수 없습니다. Claude Code에서는 `~/.claude/settings.json`에 다음을 넣으면 보낼 때마다 묻습니다. 이미 `permissions`가 있으면 그 안에 `ask`만 추가하세요.

  ```json
  { "permissions": { "ask": ["mcp__hiworks-mail__send_mail"] } }
  ```

- **`HIWORKS_SEND_ALLOW`로 받는 사람을 제한하세요.**
- **`HIWORKS_ATTACH_DIR`에는 보내도 되는 파일만 든 폴더를 지정하세요.**

그 밖에 알아둘 점입니다.

- 조회한 메일 내용은 사용 중인 AI 서비스로 전달됩니다. 회사 보안 규정을 먼저 확인하세요.
- 접속하는 곳은 `pop3s.hiworks.com:995`와 `smtps.hiworks.com:465`뿐이고, 모두 암호화 연결입니다.

## 문제 해결

먼저 연결을 확인해 보세요. 메일을 보내지 않습니다.

```
npx -y mcp-server-hiworks --check
```

| 증상 | 확인할 것 |
|---|---|
| `로그인 실패` | 웹메일의 **메일 환경설정 > POP3/SMTP**가 **사용 함**인지, OTP를 쓴다면 메일 전용 비밀번호를 넣었는지, 같은 화면의 **허용 국가**에 현재 접속한 국가가 들어 있는지 확인하세요 |
| `등록된 하이웍스 계정이 없습니다` | `npx -y mcp-server-hiworks setup`을 실행하세요 |
| `저장된 비밀번호를 풀지 못했습니다` | 등록한 PC나 Windows 사용자가 바뀐 경우입니다. `setup`을 다시 실행하세요 |
| `이 시스템에서 스크립트를 실행할 수 없으므로` | PowerShell의 실행 제한입니다. 명령 프롬프트(cmd)를 열어 같은 명령을 실행하세요 |
| AI 도구에 메일 도구가 안 보임 | `node -v`가 20.11 이상인지, Windows에서 `cmd /c`를 넣었는지 확인하고 AI 도구를 다시 시작하세요 |
| 발송 도구가 안 보임 | `HIWORKS_ENABLE_SEND`가 정확히 `1`인지 확인하고 AI 도구를 다시 시작하세요 |
| `허용 목록에 없는 주소입니다` | `HIWORKS_SEND_ALLOW`에 그 주소나 도메인을 추가하세요. 하위 도메인은 따로 적어야 합니다 |
| `첨부가 꺼져 있습니다` | `HIWORKS_ATTACH_DIR`에 첨부할 파일이 있는 폴더를 지정하세요 |
| `발송 여부를 확인할 수 없습니다` | 이미 나갔을 수 있습니다. 다시 보내기 전에 받는 사람에게 확인하세요 |
| 오래된 메일이 안 보임 | 하이웍스는 기본으로 최근 6개월 메일만 내줍니다. POP3/SMTP 화면의 **수신 대상**을 확인하세요 |
| 읽은 적 없는 메일이 읽음으로 바뀜 | POP3/SMTP 화면의 **읽음 표시**를 **POP3로 가져간 메일 읽지 않음 표시**로 바꾸세요 |

해결되지 않으면 [Issues](https://github.com/cmswow/mcp-server-hiworks/issues)에 남겨 주세요. 메일 주소, 비밀번호, 메일 내용은 지우고 올려 주세요.

## 한계

- 읽음 여부를 알 수 없고, 보통 받은 메일함만 조회됩니다. POP3 방식의 한계입니다.
- 받은 첨부 파일은 이름만 볼 수 있고, 내려받거나 내용을 읽을 수 없습니다.
- 한 번에 최근 1000통까지만 확인합니다.
- 본문 검색은 메일을 하나씩 내려받아 찾으므로 느립니다(약 200통에 30~40초). 45초가 넘으면 멈추고 어디까지 확인했는지 알려 줍니다. 큰 메일은 앞부분 3000줄까지만 찾습니다.
- 첨부는 합계 25MB, 받는 사람은 참조와 숨은 참조를 합쳐 20명까지입니다.
- HTML 메일에는 스크립트와 입력 양식을 넣을 수 없고, 이미지 파일을 본문에 직접 심을 수 없습니다.

## 업데이트와 삭제

`npx`는 처음 받은 버전을 계속 쓸 수 있습니다. 새 버전으로 바꾸려면 연결 설정의 `mcp-server-hiworks`를 `mcp-server-hiworks@latest`로 바꾸세요. AI 도구를 시작할 때마다 최신 버전을 확인합니다. 등록한 계정은 그대로 유지됩니다.

삭제하려면 AI 도구에서 연결을 지우고(Claude Code는 `claude mcp remove hiworks-mail --scope user`) 사용자 폴더의 `.hiworks-mail` 폴더를 지웁니다. macOS와 Linux에서는 저장된 비밀번호도 지웁니다.

```
security delete-generic-password -s mcp-server-hiworks   # macOS
secret-tool clear service mcp-server-hiworks             # Linux
```

## 개발

```
npm test
```

가짜 메일 서버로 검사하며, 실제 하이웍스에 접속하거나 메일을 보내지 않습니다. Windows와 `openssl`이 필요합니다. Git Bash에서 실행하면 `openssl`이 들어 있습니다.

## 라이선스

[MIT](LICENSE)
