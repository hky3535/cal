FROM ubuntu:22.04

RUN apt update && apt -y upgrade && \
    apt install -y python3 python3-pip && \
    python3 -m pip install fastapi uvicorn python-multipart -i https://pypi.mirrors.ustc.edu.cn/simple

COPY ./ /app/
WORKDIR /app/

ENTRYPOINT ["/usr/bin/python3"]
CMD ["app.py"]