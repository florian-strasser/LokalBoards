/**
 * Sends a file for a card to the server and answers with its address there.
 * `onProgress` hears how much of it has left the browser, from 0 to 1.
 *
 * An XMLHttpRequest, because `fetch` says nothing until the whole file has
 * gone. Rejects when the file does not arrive or the server does not take it.
 */
export function uploadFile(
    file: File,
    onProgress: (share: number) => void,
): Promise<string> {
    return new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.upload.onprogress = (event) => {
            if (event.lengthComputable) onProgress(event.loaded / event.total);
        };
        request.onload = () => {
            const url = request.status === 200 && request.response?.url;
            if (url) resolve(url);
            else reject(new Error(`The server answered ${request.status}`));
        };
        request.onerror = () => reject(new Error("The connection broke off"));
        request.onabort = request.onerror;

        request.open("POST", "/api/upload");
        request.responseType = "json";
        const body = new FormData();
        body.append("file", file);
        request.send(body);
    });
}
